import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'

import { defaultAssistantLimits } from './settings'
import {
    createSharedWorkerScheduler,
    sharedWorkerClusterDelayMs,
    sharedWorkerDisabledDelayMs,
    sharedWorkerEnabledDelayMs,
    sharedWorkerIdleDelayMs,
    startSharedAssistantWorker,
} from './shared-worker'

/** Drains every pending microtask chain: timer callbacks cannot run until it resolves. */
async function flushMicrotasks(): Promise<void> {
    await new Promise<void>(resolve => setImmediate(resolve))
    await new Promise<void>(resolve => setImmediate(resolve))
}

function fakeTimers() {
    let now = 0
    let nextId = 1
    const timers = new Map<number, { at: number; callback: () => void }>()
    const flush = flushMicrotasks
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

test('the fallback cadence is gentle in both Labs states, and short in a cluster', () => {
    expect(sharedWorkerEnabledDelayMs).toBe(30_000)
    expect(sharedWorkerDisabledDelayMs).toBe(60_000)
    expect(sharedWorkerClusterDelayMs).toBe(2_000)
    expect(sharedWorkerIdleDelayMs(true)).toBe(sharedWorkerClusterDelayMs)
    expect(sharedWorkerIdleDelayMs(false)).toBe(sharedWorkerEnabledDelayMs)
})

test('the cluster cadence rechecks after two seconds, not thirty', async () => {
    const timers = fakeTimers()
    let runs = 0
    const scheduler = createSharedWorkerScheduler({
        run: async () => {
            runs++
            return true
        },
        onError: () => {},
        enabledDelayMs: sharedWorkerIdleDelayMs(true),
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
    })
    scheduler.start()
    await timers.flush()
    expect(runs).toBe(1)
    await timers.advance(sharedWorkerClusterDelayMs - 1)
    expect(runs).toBe(1)
    await timers.advance(1)
    expect(runs).toBe(2)
    scheduler.stop()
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

function startTestWorker(
    database: Parameters<typeof startSharedAssistantWorker>[0]['database'],
    isEnabled: () => Promise<boolean>,
    errors: unknown[]
) {
    return startSharedAssistantWorker({
        database,
        auth: createAuth(database, {
            baseURL: 'http://localhost:3000',
            secret: 'postdot-test-secret-postdot-test-secret',
            access: createAccessStore(database, { now: () => 1_800_000_000_000 }),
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
        labs: { isEnabled },
        onError: cause => errors.push(cause),
    })
}

/** A Labs switch that counts checks and resolves barrier waiters deterministically. */
function countingLabs(enabled: boolean) {
    let checks = 0
    const waiters: Array<() => void> = []
    return {
        get checks() {
            return checks
        },
        isEnabled: async () => {
            checks++
            for (const wake of waiters.splice(0)) wake()
            return enabled
        },
        async untilChecks(expected: number): Promise<void> {
            while (checks < expected) await new Promise<void>(resolve => waiters.push(resolve))
        },
    }
}

test('the worker polls once at start, again only on wake, and never after stop', async () => {
    const opened = await openTestDatabase()
    const labs = countingLabs(false)
    const errors: unknown[] = []
    const stop = startTestWorker(opened.database, labs.isEnabled, errors)
    try {
        await labs.untilChecks(1)
        await flushMicrotasks()
        expect(labs.checks).toBe(1)
        stop.wake()
        await labs.untilChecks(2)
        await flushMicrotasks()
        expect(labs.checks).toBe(2)
    } finally {
        await stop()
    }
    stop.wake()
    await flushMicrotasks()
    expect(labs.checks).toBe(2)
    expect(errors).toEqual([])
    await opened.close()
})

test('a parked conversation returning idle never spins the poller', async () => {
    const opened = await openTestDatabase()
    const { sql } = opened.database
    const now = Date.now()
    // A queued turn parked behind a pending approval card: every poll sees
    // it in pendingConversations, and every run answers idle because the
    // model path must never claim a parked turn.
    await sql
        .statement(
            `insert into assistant_shared_conversations
             (id, created_by_name, title, connection_id, model, created_at, updated_at, last_activity_at)
             values ('parked-conversation', 'Fixture', 'Parked', 'connection', 'model', ?1, ?1, ?1)`
        )
        .run(now)
    await sql
        .statement(
            `insert into assistant_shared_turns
             (conversation_id, position, author_name, send_id, admission_ceiling, status, updated_at)
             values ('parked-conversation', 1, 'Fixture', 'send-1', '{}', 'queued', ?1)`
        )
        .run(now)
    await sql
        .statement(
            `insert into assistant_shared_approvals
             (conversation_id, position, call_id, tool, snapshot, target_key, expires_at, created_at)
             values ('parked-conversation', 1, 'call-1', 'fixture.tool', '{}', 'fixture', ?2, ?1)`
        )
        .run(now, now + 3_600_000)
    const labs = countingLabs(true)
    const errors: unknown[] = []
    const stop = startTestWorker(opened.database, labs.isEnabled, errors)
    try {
        await labs.untilChecks(1)
        // Timer barriers: a completion-driven microtask loop would
        // starve these timers and never reach the assertions.
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(labs.checks).toBe(1)
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(labs.checks).toBe(1)
        expect(errors).toEqual([])
    } finally {
        await stop()
        await opened.close()
    }
})
