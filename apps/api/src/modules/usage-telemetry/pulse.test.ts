import { describe, expect, it } from 'bun:test'

import {
    createInstallationLabsSettingsStore,
    createInstallationUsageTelemetryStore,
    type UsageCounts,
    type UsageCountsStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import {
    createUsagePulseService,
    isUsagePulseDue,
    nextUsagePulseAt,
    resolveUsageTelemetryEndpoint,
    usageFailureBackoffMs,
    usageFirstSendDelayMs,
    usagePulseIntervalMs,
    usageTelemetryEndpointProblem,
} from './pulse'
import { createUsagePulseRuntime } from './runtime'

const start = Date.parse('2026-12-10T12:00:00.000Z')
const nonce = '123e4567-e89b-12d3-a456-426614174000'
const endpoint = 'https://ingest.example.test/pulse'
const hourMs = 60 * 60 * 1000

const baseCounts: UsageCounts = {
    projects: 3,
    members: 12,
    publicationsPerWeek: 0,
    platformKinds: 2,
}

interface FetchCall {
    readonly url: string
    readonly body: string
}

function recordingFetch(calls: FetchCall[], status = 200) {
    return (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(input), body: String(init?.body ?? '') })
        return new Response('{}', { status })
    }) as typeof fetch
}

async function createHarness(
    options: {
        readonly doNotTrack?: boolean
        readonly endpointOverride?: string
        readonly fetchFn?: typeof fetch
        readonly initialEnabled?: boolean
        readonly counts?: UsageCountsStore
        readonly random?: () => number
    } = {}
) {
    const opened = await openTestDatabase()
    const database = opened.database
    let tick = start
    const settings = createInstallationUsageTelemetryStore(database, {
        now: () => tick,
        initialEnabled: options.initialEnabled ?? true,
    })
    const service = createUsagePulseService({
        settings,
        counts: options.counts ?? {
            async readCounts() {
                return baseCounts
            },
        },
        labsSettings: createInstallationLabsSettingsStore(database),
        context: () => ({
            version: '0.5.0',
            databaseKind: 'sqlite',
            features: { email: true, sso: false, assistant: true },
        }),
        now: () => tick,
        nonce: () => nonce,
        random: options.random ?? (() => 0),
        deploymentKind: () => 'docker',
        ...(options.doNotTrack === undefined ? {} : { doNotTrack: options.doNotTrack }),
        ...(options.endpointOverride === undefined
            ? {}
            : { endpointOverride: options.endpointOverride }),
        ...(options.fetchFn === undefined ? {} : { fetchFn: options.fetchFn }),
    })
    return {
        database,
        settings,
        service,
        advance(ms: number) {
            tick += ms
        },
        now: () => tick,
    }
}

describe('endpoint resolution', () => {
    it('uses the empty built-in constant and trims overrides', () => {
        expect(resolveUsageTelemetryEndpoint()).toBe('')
        expect(resolveUsageTelemetryEndpoint('')).toBe('')
        expect(resolveUsageTelemetryEndpoint('  https://ingest.example.test/pulse  ')).toBe(
            endpoint
        )
    })

    it('fails closed unless the endpoint is https without credentials', () => {
        expect(usageTelemetryEndpointProblem('https://ingest.example.test/pulse')).toBeNull()
        expect(usageTelemetryEndpointProblem('http://ingest.example.test/pulse')).not.toBeNull()
        expect(
            usageTelemetryEndpointProblem('https://user:secret@ingest.example.test/pulse')
        ).not.toBeNull()
        expect(usageTelemetryEndpointProblem('not a url')).not.toBeNull()
        expect(usageTelemetryEndpointProblem('http://127.0.0.1:8787/pulse')).toBeNull()
        expect(resolveUsageTelemetryEndpoint('http://ingest.example.test/pulse')).toBe('')
        expect(resolveUsageTelemetryEndpoint('https://user:secret@ingest.example.test/p')).toBe('')
    })
})

describe('weekly due check', () => {
    it('is due at once, then only seven days after the last send', () => {
        expect(isUsagePulseDue(null, start)).toBe(true)
        expect(isUsagePulseDue(start, start + usagePulseIntervalMs - 1)).toBe(false)
        expect(isUsagePulseDue(start, start + usagePulseIntervalMs)).toBe(true)
        expect(nextUsagePulseAt(null)).toBeNull()
        expect(nextUsagePulseAt(start)).toBe(start + usagePulseIntervalMs)
    })

    it('backs off 1 h, 6 h, then 24 h after failures', () => {
        expect(usageFailureBackoffMs(1)).toBe(hourMs)
        expect(usageFailureBackoffMs(2)).toBe(6 * hourMs)
        expect(usageFailureBackoffMs(3)).toBe(24 * hourMs)
        expect(usageFailureBackoffMs(9)).toBe(24 * hourMs)
    })

    it('delays the first send by a random part of the first week', () => {
        expect(usageFirstSendDelayMs(() => 0)).toBe(0)
        expect(usageFirstSendDelayMs(() => 0.5)).toBe(usagePulseIntervalMs / 2)
        expect(usageFirstSendDelayMs(() => 0.999)).toBeLessThan(usagePulseIntervalMs)
    })
})

describe('usage pulse sending gates', () => {
    it('sends nothing while the endpoint is unset, even with the switch on', async () => {
        const calls: FetchCall[] = []
        const harness = await createHarness({ fetchFn: recordingFetch(calls) })
        try {
            expect(harness.service.endpointConfigured).toBe(false)
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'endpoint_unset',
            })
            expect(calls).toEqual([])
            expect((await harness.settings.read()).lastSentAt).toBeNull()
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('sends nothing when the administrator turned the switch off', async () => {
        const calls: FetchCall[] = []
        const harness = await createHarness({
            endpointOverride: endpoint,
            fetchFn: recordingFetch(calls),
        })
        try {
            await harness.settings.write({ enabled: false })
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'opted_out',
            })
            expect(calls).toEqual([])
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('sends nothing under DO_NOT_TRACK, whatever the saved switch says', async () => {
        const calls: FetchCall[] = []
        const harness = await createHarness({
            endpointOverride: endpoint,
            doNotTrack: true,
            fetchFn: recordingFetch(calls),
        })
        try {
            expect((await harness.settings.read()).enabled).toBe(true)
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'do_not_track',
            })
            expect(calls).toEqual([])
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('sends with the switch on and an endpoint set, with no notice recorded', async () => {
        const calls: FetchCall[] = []
        const harness = await createHarness({
            endpointOverride: endpoint,
            fetchFn: recordingFetch(calls),
        })
        try {
            // The first attempt arms the (zero-length, in this harness) first delay.
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'not_due',
            })
            expect(calls).toEqual([])
            expect((await harness.service.attemptSend()).sent).toBe(true)
            expect(calls).toHaveLength(1)
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('does not seed on when POSTDOT_TELEMETRY=false, until an administrator saves', async () => {
        const harness = await createHarness({ initialEnabled: false })
        try {
            expect((await harness.settings.read()).enabled).toBe(false)
            await harness.settings.write({ enabled: true })
            expect((await harness.settings.read()).enabled).toBe(true)
        } finally {
            await closeTestDatabase(harness.database)
        }
    })
})

describe('usage pulse sending', () => {
    it('sends once, records the time, and waits seven days', async () => {
        const calls: FetchCall[] = []
        const harness = await createHarness({
            endpointOverride: endpoint,
            fetchFn: recordingFetch(calls),
        })
        try {
            // The first attempt arms the (zero-length, in this harness) first delay.
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'not_due',
            })
            const attempt = await harness.service.attemptSend()
            expect(attempt.sent).toBe(true)
            expect(calls).toHaveLength(1)
            expect(calls[0]?.url).toBe(endpoint)
            const body = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>
            expect(body.week).toBe('2026-W50')
            expect(body.versionFamily).toBe('0.5')
            expect(body.nonce).toBe(nonce)
            expect(body.arch).toBeUndefined()
            expect(body.labs).toBeUndefined()
            expect(body.labsEnabled).toBe('0')
            expect(body.counts).toEqual({
                projects: '1-5',
                members: '6-20',
                publicationsPerWeek: '0',
                platformKinds: '1-5',
            })
            expect((await harness.settings.read()).lastSentAt).toBe(start)

            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'not_due',
            })
            expect(calls).toHaveLength(1)

            harness.advance(usagePulseIntervalMs)
            const second = await harness.service.attemptSend()
            expect(second.sent).toBe(true)
            expect(calls).toHaveLength(2)
            expect((await harness.settings.read()).lastSentAt).toBe(start + usagePulseIntervalMs)
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('waits out the random first-send delay before the first pulse', async () => {
        const calls: FetchCall[] = []
        const harness = await createHarness({
            endpointOverride: endpoint,
            fetchFn: recordingFetch(calls),
            random: () => 0.5,
        })
        try {
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'not_due',
            })
            const armed = (await harness.settings.read()).nextAttemptAt
            expect(armed).toBeGreaterThan(start)
            expect(armed).toBeLessThanOrEqual(start + usagePulseIntervalMs)
            expect(calls).toEqual([])

            harness.advance(usagePulseIntervalMs / 2)
            expect((await harness.service.attemptSend()).sent).toBe(true)
            expect(calls).toHaveLength(1)
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('reuses the pending nonce and backs off 1 h then 6 h after failures', async () => {
        const calls: FetchCall[] = []
        let status = 503
        const harness = await createHarness({
            endpointOverride: endpoint,
            fetchFn: (async (input: string | URL | Request, init?: RequestInit) => {
                calls.push({ url: String(input), body: String(init?.body ?? '') })
                return new Response('{}', { status })
            }) as typeof fetch,
        })
        try {
            await harness.service.attemptSend() // arms the first delay
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'send_failed',
            })
            expect(calls).toHaveLength(1)
            expect(await harness.settings.read()).toMatchObject({
                failureCount: 1,
                lastAttemptStatus: 'failed',
                pendingNonce: nonce,
                pendingWeek: '2026-W50',
                lastSentAt: null,
            })

            // Inside the 1 h backoff, no retry leaves the process.
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'not_due',
            })
            expect(calls).toHaveLength(1)

            harness.advance(hourMs)
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'send_failed',
            })
            expect(calls).toHaveLength(2)
            const retryBody = JSON.parse(calls[1]?.body ?? '{}') as Record<string, unknown>
            expect(retryBody.nonce).toBe(nonce)
            expect(retryBody.week).toBe('2026-W50')

            // The second failure waits 6 h.
            harness.advance(hourMs)
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'not_due',
            })
            expect(calls).toHaveLength(2)

            status = 200
            harness.advance(5 * hourMs)
            expect((await harness.service.attemptSend()).sent).toBe(true)
            expect(calls).toHaveLength(3)
            const sentBody = JSON.parse(calls[2]?.body ?? '{}') as Record<string, unknown>
            expect(sentBody.nonce).toBe(nonce)
            expect(await harness.settings.read()).toMatchObject({
                failureCount: 0,
                pendingNonce: null,
                lastAttemptStatus: 'sent',
            })
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('drops the pending pulse on a 4xx and rebuilds for the current week', async () => {
        const calls: FetchCall[] = []
        let status = 400
        const harness = await createHarness({
            endpointOverride: endpoint,
            fetchFn: (async (input: string | URL | Request, init?: RequestInit) => {
                calls.push({ url: String(input), body: String(init?.body ?? '') })
                return new Response('{}', { status })
            }) as typeof fetch,
        })
        try {
            await harness.service.attemptSend() // arms the first delay
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'send_failed',
            })
            const afterRejection = await harness.settings.read()
            expect(afterRejection.pendingNonce).toBeNull()
            expect(afterRejection.pendingWeek).toBeNull()
            // Due again at once: the next check builds a fresh pulse.
            expect(afterRejection.nextAttemptAt).toBe(start)

            status = 200
            harness.advance(usagePulseIntervalMs + hourMs)
            expect((await harness.service.attemptSend()).sent).toBe(true)
            expect(calls).toHaveLength(2)
            const rebuilt = JSON.parse(calls[1]?.body ?? '{}') as Record<string, unknown>
            // The pending week was 2026-W50; the rebuild uses the new week.
            expect(rebuilt.week).toBe('2026-W51')
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('records an unreachable ingest as a failed attempt with backoff', async () => {
        const harness = await createHarness({
            endpointOverride: endpoint,
            fetchFn: (async () => {
                throw new Error('connection refused')
            }) as unknown as typeof fetch,
        })
        try {
            await harness.service.attemptSend()
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'send_failed',
            })
            expect(await harness.settings.read()).toMatchObject({
                failureCount: 1,
                lastAttemptStatus: 'failed',
                lastSentAt: null,
            })
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('surfaces an invalid pulse as a failed attempt instead of throwing', async () => {
        const calls: FetchCall[] = []
        const harness = await createHarness({
            endpointOverride: endpoint,
            fetchFn: recordingFetch(calls),
            counts: {
                async readCounts() {
                    return { ...baseCounts, projects: -1 }
                },
            },
        })
        try {
            await harness.service.attemptSend()
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'send_failed',
            })
            expect(calls).toEqual([])
            expect(await harness.settings.read()).toMatchObject({
                failureCount: 1,
                lastAttemptStatus: 'invalid_pulse',
                lastSentAt: null,
            })
        } finally {
            await closeTestDatabase(harness.database)
        }
    })

    it('builds the next pulse without sending it', async () => {
        const calls: FetchCall[] = []
        const harness = await createHarness({ fetchFn: recordingFetch(calls) })
        try {
            const pulse = await harness.service.buildNextPulse()
            expect(pulse.schemaVersion).toBe(1)
            expect(pulse.week).toBe('2026-W50')
            expect(pulse.versionFamily).toBe('0.5')
            expect(pulse.features).toEqual({ email: true, sso: false, assistant: true })
            expect(calls).toEqual([])
        } finally {
            await closeTestDatabase(harness.database)
        }
    })
})

describe('usage pulse runtime', () => {
    it('checks on start and on the interval, then stops', async () => {
        let checks = 0
        const runtime = createUsagePulseRuntime(
            {
                async attemptSend() {
                    checks += 1
                    return { sent: false, reason: 'not_due' } as const
                },
            },
            { intervalMs: 5 }
        )
        runtime.start()
        const deadline = Date.now() + 2_000
        while (checks < 3 && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 10))
        }
        expect(checks).toBeGreaterThanOrEqual(3)
        await runtime.stop()
        const stoppedAt = checks
        await new Promise(resolve => setTimeout(resolve, 30))
        expect(checks).toBe(stoppedAt)
    })
})
