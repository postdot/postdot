import { describe, expect, test } from 'bun:test'

import { createLatestWriteQueue } from './project-video-retention-section'

function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

/** Lets queued microtasks run without timers. */
async function flushMicrotasks(rounds = 10) {
    for (let i = 0; i < rounds; i++) await Promise.resolve()
}

describe('latest write queue (video retention type-then-toggle)', () => {
    test('serializes writes and applies only the latest response', async () => {
        const queue = createLatestWriteQueue()
        const calls: (number | null)[] = []
        let running = 0
        let maxRunning = 0
        const daysSave = deferred<number | null>()
        const toggleSave = deferred<number | null>()
        const applied: (number | null)[] = []
        const errors: unknown[] = []

        // Typing 30 days and blurring issues the days save; clicking the
        // switch off right after issues the toggle save behind it.
        const daysRun = queue.run(
            async () => {
                running++
                maxRunning = Math.max(maxRunning, running)
                calls.push(30)
                try {
                    return await daysSave.promise
                } finally {
                    running--
                }
            },
            value => applied.push(value),
            error => errors.push(error)
        )
        await flushMicrotasks()
        const toggleRun = queue.run(
            async () => {
                running++
                maxRunning = Math.max(maxRunning, running)
                calls.push(null)
                try {
                    return await toggleSave.promise
                } finally {
                    running--
                }
            },
            value => applied.push(value),
            error => errors.push(error)
        )
        await flushMicrotasks()
        // The toggle write waits for the days write instead of racing it.
        expect(calls).toEqual([30])

        daysSave.resolve(30)
        await flushMicrotasks()
        expect(calls).toEqual([30, null])
        // The days response is superseded by the toggle and never applied.
        expect(applied).toEqual([])

        toggleSave.resolve(null)
        await Promise.all([daysRun, toggleRun])
        expect(maxRunning).toBe(1)
        expect(applied).toEqual([null])
        expect(errors).toEqual([])
    })

    test('drops a superseded failure and reports the latest failure', async () => {
        const queue = createLatestWriteQueue()
        const first = deferred<number>()
        const second = deferred<number>()
        const applied: number[] = []
        const errors: unknown[] = []

        const firstRun = queue.run(
            () => first.promise,
            value => applied.push(value),
            error => errors.push(error)
        )
        const secondRun = queue.run(
            () => second.promise,
            value => applied.push(value),
            error => errors.push(error)
        )
        await flushMicrotasks()
        first.reject(new Error('days save failed'))
        await flushMicrotasks()
        expect(errors).toEqual([])

        second.reject(new Error('toggle save failed'))
        await Promise.all([firstRun, secondRun])
        expect(applied).toEqual([])
        expect(errors).toEqual([new Error('toggle save failed')])
    })

    test('applies a single write normally', async () => {
        const queue = createLatestWriteQueue()
        const applied: number[] = []
        await queue.run(
            async () => 14,
            value => applied.push(value),
            () => {}
        )
        expect(applied).toEqual([14])
    })
})
