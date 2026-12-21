import { describe, expect, test } from 'bun:test'

import { createRuntimeStartupSupervisor } from './runtime-startup'

function connectionRefused(): Error {
    return new Error('ConnectionRefused: S3 endpoint refused the connection')
}

/** Mirrors the guarded runtimes: `start()` after the first is a no-op. */
function guardedRuntime() {
    let started = false
    return {
        starts: 0,
        start() {
            if (started) return
            started = true
            this.starts += 1
        },
    }
}

describe('createRuntimeStartupSupervisor', () => {
    test('retries transient startup failures with backoff and starts runtimes once', async () => {
        const runtime = guardedRuntime()
        const delays: number[] = []
        const failures: { attempt: number; delayMs: number | null }[] = []
        let attempts = 0
        const supervisor = createRuntimeStartupSupervisor({
            isActive: () => true,
            start: async () => {
                attempts += 1
                // A partially started runtime must not be started again on retry.
                runtime.start()
                if (attempts < 3) throw connectionRefused()
            },
            onFailure: (_error, attempt, delayMs) => failures.push({ attempt, delayMs }),
            sleep: async delayMs => {
                delays.push(delayMs)
            },
        })

        await supervisor.start()

        expect(attempts).toBe(3)
        expect(runtime.starts).toBe(1)
        expect(delays).toEqual([1_000, 2_000])
        expect(failures).toEqual([
            { attempt: 1, delayMs: 1_000 },
            { attempt: 2, delayMs: 2_000 },
        ])
        expect(supervisor.state).toBe('started')
        expect(supervisor.attempt).toBe(3)
    })

    test('caps the backoff and reports exhaustion after maxAttempts', async () => {
        const delays: number[] = []
        const failures: { attempt: number; delayMs: number | null }[] = []
        let attempts = 0
        const supervisor = createRuntimeStartupSupervisor({
            isActive: () => true,
            start: async () => {
                attempts += 1
                throw connectionRefused()
            },
            onFailure: (_error, attempt, delayMs) => failures.push({ attempt, delayMs }),
            initialDelayMs: 100,
            maximumDelayMs: 250,
            maxAttempts: 5,
            sleep: async delayMs => {
                delays.push(delayMs)
            },
        })

        await supervisor.start()

        expect(attempts).toBe(5)
        expect(delays).toEqual([100, 200, 250, 250])
        expect(failures.at(-1)).toEqual({ attempt: 5, delayMs: null })
        expect(supervisor.state).toBe('failed')
    })

    test('stop() during the retry wait cancels the pending attempt', async () => {
        const waiting = Promise.withResolvers<void>()
        let attempts = 0
        let sleepAborted = false
        const supervisor = createRuntimeStartupSupervisor({
            isActive: () => true,
            start: async () => {
                attempts += 1
                throw connectionRefused()
            },
            onFailure: () => waiting.resolve(),
            sleep: (_delayMs, signal) =>
                new Promise<void>((_resolve, reject) => {
                    signal.addEventListener(
                        'abort',
                        () => {
                            sleepAborted = true
                            reject(new Error('aborted'))
                        },
                        { once: true }
                    )
                }),
        })

        const run = supervisor.start()
        await waiting.promise
        expect(supervisor.state).toBe('waiting_to_retry')

        supervisor.stop()
        await run

        expect(sleepAborted).toBe(true)
        expect(attempts).toBe(1)
        expect(supervisor.state).toBe('stopped')
    })

    test('leadership loss during the retry wait prevents further attempts', async () => {
        const waiting = Promise.withResolvers<void>()
        const releaseSleep = Promise.withResolvers<void>()
        let attempts = 0
        let active = true
        const supervisor = createRuntimeStartupSupervisor({
            isActive: () => active,
            start: async () => {
                attempts += 1
                throw connectionRefused()
            },
            onFailure: () => waiting.resolve(),
            sleep: async () => {
                await releaseSleep.promise
            },
        })

        const run = supervisor.start()
        await waiting.promise
        active = false
        releaseSleep.resolve()
        await run

        expect(attempts).toBe(1)
        expect(supervisor.state).toBe('stopped')
    })

    test('shutdown during an attempt stops without scheduling a retry', async () => {
        const delays: number[] = []
        let attempts = 0
        let active = true
        const supervisor = createRuntimeStartupSupervisor({
            isActive: () => active,
            start: async () => {
                attempts += 1
                active = false
                throw connectionRefused()
            },
            sleep: async delayMs => {
                delays.push(delayMs)
            },
        })

        await supervisor.start()

        expect(attempts).toBe(1)
        expect(delays).toEqual([])
        expect(supervisor.state).toBe('stopped')
    })

    test('start() is idempotent while running and after success', async () => {
        let attempts = 0
        const supervisor = createRuntimeStartupSupervisor({
            isActive: () => true,
            start: async () => {
                attempts += 1
            },
            sleep: async () => {},
        })

        const first = supervisor.start()
        const second = supervisor.start()
        await Promise.all([first, second])
        await supervisor.start()

        expect(attempts).toBe(1)
        expect(supervisor.state).toBe('started')
    })

    test('rejects invalid backoff options', () => {
        const base = { isActive: () => true, start: async () => {} }
        expect(() => createRuntimeStartupSupervisor({ ...base, initialDelayMs: 0 })).toThrow()
        expect(() =>
            createRuntimeStartupSupervisor({ ...base, initialDelayMs: 100, maximumDelayMs: 50 })
        ).toThrow()
        expect(() => createRuntimeStartupSupervisor({ ...base, maxAttempts: 0 })).toThrow()
    })
})
