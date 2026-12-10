import { describe, expect, it } from 'bun:test'

import {
    createInstallationLabsSettingsStore,
    createInstallationUsageTelemetryStore,
    type UsageCountsStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import {
    createUsagePulseService,
    isUsagePulseDue,
    nextUsagePulseAt,
    resolveUsageTelemetryEndpoint,
    usagePulseIntervalMs,
} from './pulse'
import { createUsagePulseRuntime } from './runtime'

const start = Date.parse('2026-12-10T12:00:00.000Z')
const nonce = '123e4567-e89b-12d3-a456-426614174000'
const endpoint = 'https://ingest.example.test/pulse'

const counts: UsageCountsStore = {
    async readCounts() {
        return {
            projects: 3,
            members: 12,
            publicationsPerWeek: 0,
            channelsByPlatform: { bluesky: 2, manual: 1 },
        }
    },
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
        counts,
        labsSettings: createInstallationLabsSettingsStore(database),
        context: () => ({
            version: '0.5.0',
            databaseKind: 'sqlite',
            features: { email: true, oidc: false, assistant: true },
        }),
        now: () => tick,
        nonce: () => nonce,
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
})

describe('weekly due check', () => {
    it('is due at once, then only seven days after the last send', () => {
        expect(isUsagePulseDue(null, start)).toBe(true)
        expect(isUsagePulseDue(start, start + usagePulseIntervalMs - 1)).toBe(false)
        expect(isUsagePulseDue(start, start + usagePulseIntervalMs)).toBe(true)
        expect(nextUsagePulseAt(null)).toBeNull()
        expect(nextUsagePulseAt(start)).toBe(start + usagePulseIntervalMs)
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
            expect(await harness.service.effectiveEnabled()).toBe(false)
            expect(await harness.service.attemptSend()).toEqual({
                sent: false,
                reason: 'do_not_track',
            })
            expect(calls).toEqual([])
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
            const attempt = await harness.service.attemptSend()
            expect(attempt.sent).toBe(true)
            expect(calls).toHaveLength(1)
            expect(calls[0]?.url).toBe(endpoint)
            const body = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>
            expect(body.week).toBe('2026-W50')
            expect(body.versionFamily).toBe('0.5')
            expect(body.nonce).toBe(nonce)
            expect(body.counts).toEqual({
                projects: '1-5',
                members: '6-20',
                publicationsPerWeek: '0',
                channelsByPlatform: { bluesky: '1-5', manual: '1-5' },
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

    it('records no send time when the ingest refuses or cannot be reached', async () => {
        const refused = await createHarness({
            endpointOverride: endpoint,
            fetchFn: recordingFetch([], 503),
        })
        try {
            expect(await refused.service.attemptSend()).toEqual({
                sent: false,
                reason: 'send_failed',
            })
            expect((await refused.settings.read()).lastSentAt).toBeNull()
        } finally {
            await closeTestDatabase(refused.database)
        }

        const unreachable = await createHarness({
            endpointOverride: endpoint,
            fetchFn: (async () => {
                throw new Error('connection refused')
            }) as unknown as typeof fetch,
        })
        try {
            expect(await unreachable.service.attemptSend()).toEqual({
                sent: false,
                reason: 'send_failed',
            })
            expect((await unreachable.settings.read()).lastSentAt).toBeNull()
        } finally {
            await closeTestDatabase(unreachable.database)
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
            expect(pulse.features).toEqual({ email: true, oidc: false, assistant: true })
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
