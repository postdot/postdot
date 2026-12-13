import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'

import { defaultAssistantLimits } from './settings'
import {
    createSharedWorkerScheduler,
    sharedWorkerDisabledDelayMs,
    sharedWorkerEnabledDelayMs,
    startSharedAssistantWorker,
} from './shared-worker'

function fakeTimers() {
    let now = 0
    let nextId = 1
    const timers = new Map<number, { at: number; callback: () => void }>()
    const flush = async () => {
        for (let index = 0; index < 20; index++) await Promise.resolve()
    }
    return {
        setTimer(callback: () => void, delayMs: number): number {
            const id = nextId++
            timers.set(id, { at: now + delayMs, callback })
            return id
        },
        clearTimer(handle: unknown): void {
            timers.delete(handle as number)
        },
        async advance(ms: number): Promise<void> {
            const target = now + ms
            for (;;) {
                const due = [...timers.entries()]
                    .filter(([, timer]) => timer.at <= target)
                    .sort((left, right) => left[1].at - right[1].at)[0]
                if (due === undefined) break
                now = due[1].at
                timers.delete(due[0])
                due[1].callback()
                await flush()
            }
            now = target
            await flush()
        },
        flush,
    }
}

test('the fallback cadence is gentle in both Labs states', () => {
    expect(sharedWorkerEnabledDelayMs).toBe(30_000)
    expect(sharedWorkerDisabledDelayMs).toBe(60_000)
})

test('the poller runs at once at start, then waits out the idle fallback', async () => {
    const timers = fakeTimers()
    let runs = 0
    const scheduler = createSharedWorkerScheduler({
        run: async () => {
            runs++
            return true
        },
        onError: () => {},
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
    })
    scheduler.start()
    await timers.flush()
    expect(runs).toBe(1)
    // The old one-second interval would have fired here.
    await timers.advance(1000)
    expect(runs).toBe(1)
    await timers.advance(sharedWorkerEnabledDelayMs - 1000)
    expect(runs).toBe(2)
    scheduler.stop()
})

test('with Labs off the fallback waits the longer disabled cadence', async () => {
    const timers = fakeTimers()
    let runs = 0
    const scheduler = createSharedWorkerScheduler({
        run: async () => {
            runs++
            return false
        },
        onError: () => {},
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
    })
    scheduler.start()
    await timers.flush()
    expect(runs).toBe(1)
    await timers.advance(sharedWorkerEnabledDelayMs)
    expect(runs).toBe(1)
    await timers.advance(sharedWorkerDisabledDelayMs - sharedWorkerEnabledDelayMs)
    expect(runs).toBe(2)
    scheduler.stop()
})

test('wake runs a poll now and restarts the fallback from that run', async () => {
    const timers = fakeTimers()
    let runs = 0
    const scheduler = createSharedWorkerScheduler({
        run: async () => {
            runs++
            return true
        },
        onError: () => {},
        enabledDelayMs: 30_000,
        disabledDelayMs: 60_000,
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
    })
    scheduler.start()
    await timers.flush()
    expect(runs).toBe(1)
    await timers.advance(10_000)
    scheduler.wake()
    await timers.flush()
    expect(runs).toBe(2)
    await timers.advance(29_999)
    expect(runs).toBe(2)
    await timers.advance(1)
    expect(runs).toBe(3)
    scheduler.stop()
})

test('a wake during a running poll queues exactly one follow-up poll', async () => {
    const timers = fakeTimers()
    let runs = 0
    let release: () => void = () => {}
    const scheduler = createSharedWorkerScheduler({
        run: () => {
            runs++
            if (runs === 1)
                return new Promise<boolean>(resolve => {
                    release = () => resolve(true)
                })
            return Promise.resolve(true)
        },
        onError: () => {},
        enabledDelayMs: 30_000,
        disabledDelayMs: 60_000,
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
    })
    scheduler.start()
    await timers.flush()
    expect(runs).toBe(1)
    scheduler.wake()
    scheduler.wake()
    await timers.flush()
    expect(runs).toBe(1)
    release()
    await timers.flush()
    expect(runs).toBe(2)
    await timers.advance(30_000)
    expect(runs).toBe(3)
    scheduler.stop()
})

test('a failed poll is reported and the fallback cadence continues', async () => {
    const timers = fakeTimers()
    const errors: unknown[] = []
    let runs = 0
    const scheduler = createSharedWorkerScheduler({
        run: async () => {
            runs++
            if (runs === 1) throw new Error('boom')
            return true
        },
        onError: cause => errors.push(cause),
        enabledDelayMs: 30_000,
        disabledDelayMs: 60_000,
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
    })
    scheduler.start()
    await timers.flush()
    expect(runs).toBe(1)
    expect(errors).toHaveLength(1)
    // The failure kept the previous (disabled) cadence.
    await timers.advance(30_000)
    expect(runs).toBe(1)
    await timers.advance(30_000)
    expect(runs).toBe(2)
    scheduler.stop()
    await timers.advance(300_000)
    expect(runs).toBe(2)
    scheduler.wake()
    await timers.flush()
    expect(runs).toBe(2)
})

test('the worker polls once at start, again only on wake, and never after stop', async () => {
    const opened = await openTestDatabase()
    let checks = 0
    const errors: unknown[] = []
    const stop = startSharedAssistantWorker({
        database: opened.database,
        auth: createAuth(opened.database, {
            baseURL: 'http://localhost:3000',
            secret: 'postdot-test-secret-postdot-test-secret',
            access: createAccessStore(opened.database, { now: () => 1_800_000_000_000 }),
            allowAdditionalSignups: true,
        }),
        origin: 'http://localhost:3000',
        dispatch: async () => new Response(null, { status: 404 }),
        settings: {
            current: () => ({
                defaultConnectionId: 'connection',
                defaultModel: 'model',
                connections: [],
                limits: defaultAssistantLimits,
            }),
        },
        labs: {
            isEnabled: async () => {
                checks++
                return false
            },
        },
        onError: cause => errors.push(cause),
    })
    // With Labs off the whole poll chain is microtasks: settings, the fake
    // switch, return. Flushing them settles the poll without any timer.
    const flush = async () => {
        for (let index = 0; index < 50; index++) await Promise.resolve()
    }
    try {
        await flush()
        expect(checks).toBe(1)
        stop.wake()
        await flush()
        expect(checks).toBe(2)
    } finally {
        await stop()
    }
    stop.wake()
    await flush()
    expect(checks).toBe(2)
    expect(errors).toEqual([])
    await opened.close()
})
