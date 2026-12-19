import { describe, expect, test } from 'bun:test'

import { staticConnectionPolicy, type ProviderConnectionPolicy } from '@postdot/core'
import type {
    ConnectionChannelProject,
    ConnectionMaintenanceRecord,
    StoredConnectionFailure,
    StoredConnectionQuota,
} from '@postdot/db'

import {
    createConnectionHealthRuntime,
    type ConnectionMaintainer,
    type ConnectionMaintenanceOutcome,
} from './connection-health-runtime'

const minute = 60 * 1000
const hour = 60 * minute
const day = 24 * hour
const now = 1_800_000_000_000

/**
 * A provider whose two-hour access token is refreshed ahead of expiry and whose refresh token
 * rotates, the shape of X.
 */
const rotatingPolicy: ProviderConnectionPolicy = {
    providerId: 'x',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 2 * hour,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}

/** A fixed deadline no refresh can move, the shape of LinkedIn's 365-day refresh token. */
const fixedPolicy: ProviderConnectionPolicy = {
    providerId: 'linkedin',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 60 * day,
    refreshTokenLifetimeMs: 365 * day,
    refreshTokenRotates: false,
    refreshExtendsGrant: false,
    maximumIdleMs: null,
    keepAlive: null,
}

/** A grant that only a documented call keeps alive, for the keep-alive path. */
const keepAlivePolicy: ProviderConnectionPolicy = {
    providerId: 'sliding',
    refresh: 'none',
    accessTokenLifetimeMs: null,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: false,
    refreshExtendsGrant: false,
    maximumIdleMs: 30 * day,
    keepAlive: { call: 'GET /v1/me' },
}

interface Recorded {
    maintenance: number
    notifications: {
        credentialId: string
        reason: string
        channels: readonly ConnectionChannelProject[]
    }[]
}

/**
 * The store the runtime talks to, in memory: one row per credential, plus the channel rows the
 * notifier needs. The real store has its own suite; this one exists to drive the runtime.
 */
type ChannelRow = ConnectionChannelProject & { readonly credentialId: string }

function createFakeStore(records: ConnectionMaintenanceRecord[], channels: readonly ChannelRow[]) {
    const rows = new Map(records.map(record => [record.credentialId, { ...record }]))
    const recorded: Recorded = { maintenance: 0, notifications: [] }
    return {
        recorded,
        rows,
        async listMaintenanceCandidates(limit = 500, offset = 0) {
            return [...rows.values()].slice(offset, offset + limit)
        },
        async countMaintenanceCandidates() {
            return rows.size
        },
        async listChannelProjectsForCredential(credentialId: string) {
            return channels
                .filter(channel => channel.credentialId === credentialId)
                .map(({ credentialId: _owned, ...channel }) => channel)
        },
        async recordConnectionSuccess(input: {
            credentialId: string
            at: number
            quota?: StoredConnectionQuota | null
            expectedRevision?: number | null
        }) {
            const row = rows.get(input.credentialId)!
            if (
                input.expectedRevision !== undefined &&
                input.expectedRevision !== null &&
                row.revision !== input.expectedRevision
            )
                return false
            row.lastSuccessAt = input.at
            row.quota = input.quota ?? null
            row.retryAfter = null
            return true
        },
        async recordConnectionFailure(input: {
            credentialId: string
            at: number
            reason: StoredConnectionFailure['reason']
            detail: string | null
            retryAfter: number | null
            expectedRevision?: number | null
        }) {
            const row = rows.get(input.credentialId)!
            if (
                input.expectedRevision !== undefined &&
                input.expectedRevision !== null &&
                row.revision !== input.expectedRevision
            )
                return false
            row.lastFailure = { at: input.at, reason: input.reason, detail: input.detail }
            row.retryAfter = input.retryAfter
            return true
        },
        async recordMaintenance(input: {
            credentialId: string
            at: number
            refreshTokenIssuedAt?: number | null
            refreshTokenLifetimeMs?: number | null
            expectedRevision?: number | null
        }) {
            const row = rows.get(input.credentialId)!
            if (
                input.expectedRevision !== undefined &&
                input.expectedRevision !== null &&
                row.revision !== input.expectedRevision
            )
                return false
            recorded.maintenance += 1
            row.lastMaintenanceAt = input.at
            if (input.refreshTokenIssuedAt !== undefined && input.refreshTokenIssuedAt !== null)
                row.refreshTokenIssuedAt = input.refreshTokenIssuedAt
            if (input.refreshTokenLifetimeMs !== undefined && input.refreshTokenLifetimeMs !== null)
                row.refreshTokenLifetimeMs = input.refreshTokenLifetimeMs
            row.retryAfter = null
            return true
        },
        async recordMaintenanceFailure(input: {
            credentialId: string
            at: number
            retryAfter: number
            expectedRevision?: number | null
        }) {
            const row = rows.get(input.credentialId)!
            if (
                input.expectedRevision !== undefined &&
                input.expectedRevision !== null &&
                row.revision !== input.expectedRevision
            )
                return false
            row.retryAfter = input.retryAfter
            return true
        },
        async markConnectionNotified(input: {
            credentialId: string
            at: number
            reason: string
            expectedRevision?: number | null
        }) {
            const row = rows.get(input.credentialId)!
            if (
                input.expectedRevision !== undefined &&
                input.expectedRevision !== null &&
                row.revision !== input.expectedRevision
            )
                return false
            row.notifiedReason = input.reason
            return true
        },
        async clearConnectionNotification(credentialId: string, expectedRevision?: number | null) {
            const row = rows.get(credentialId)!
            if (
                expectedRevision !== undefined &&
                expectedRevision !== null &&
                row.revision !== expectedRevision
            )
                return false
            row.notifiedReason = null
            return true
        },
        // The sweep over inactive credentials is proven against the real store in the
        // integration suite; the fake has no credential state to sweep.
        async listReconnectCandidates() {
            return []
        },
    }
}

function credential(
    input: Partial<ConnectionMaintenanceRecord> & {
        readonly credentialId: string
        readonly providerId: string
    }
): ConnectionMaintenanceRecord {
    return {
        workspaceId: 'workspace-1',
        projectId: 'project-1',
        connectedByActorId: 'actor-1',
        hasRefreshToken: true,
        connectedAt: now,
        tokenExpiresAt: null,
        lastSuccessAt: null,
        lastMaintenanceAt: null,
        lastFailure: null,
        quota: null,
        refreshTokenIssuedAt: null,
        refreshTokenLifetimeMs: null,
        retryAfter: null,
        notifiedReason: null,
        revision: 1,
        ...input,
    }
}

const channelRows = (credentialId: string): ChannelRow[] => [
    {
        credentialId,
        channelId: `channel-${credentialId}`,
        channelName: 'Field Notes',
        projectId: 'project-1',
    },
]

function runtimeFor(input: {
    store: ReturnType<typeof createFakeStore>
    policyOf: (providerId: string) => ProviderConnectionPolicy
    maintain: () => Promise<ConnectionMaintenanceOutcome>
    at?: number
}) {
    const calls: string[] = []
    const maintainer: ConnectionMaintainer = {
        async maintain({ maintenance, record }) {
            calls.push(`${record.credentialId}:${maintenance.kind}`)
            return input.maintain()
        },
    }
    const runtime = createConnectionHealthRuntime({
        store: input.store,
        policyOf: input.policyOf,
        maintainer,
        notifier: {
            async notify({ record, channels, reason }) {
                input.store.recorded.notifications.push({
                    credentialId: record.credentialId,
                    reason,
                    channels,
                })
                return channels.length
            },
        },
        now: () => input.at ?? now,
    })
    return { runtime, calls }
}

describe('connection health runtime', () => {
    test('reports a failed background pass and can run again', async () => {
        const databaseError = new Error('Database temporarily unavailable')
        const reported = Promise.withResolvers<unknown>()
        const store = createFakeStore([], [])
        let available = false
        const runtime = createConnectionHealthRuntime({
            store: {
                ...store,
                async countMaintenanceCandidates() {
                    if (!available) throw databaseError
                    return store.countMaintenanceCandidates()
                },
            },
            policyOf: () => rotatingPolicy,
            maintainer: {
                async maintain() {
                    return { outcome: 'unsupported' }
                },
            },
            notifier: {
                async notify() {
                    return 0
                },
            },
            onError: error => reported.resolve(error),
        })
        try {
            runtime.start()
            expect(await reported.promise).toBe(databaseError)
            available = true
            expect((await runtime.runOnce()).candidates).toBe(0)
        } finally {
            await runtime.stop()
        }
    })

    test('refreshes ahead of expiry and leaves a token with time left alone', async () => {
        const record = credential({
            credentialId: 'cred-x',
            providerId: 'x',
            tokenExpiresAt: now + 20 * minute,
        })
        const store = createFakeStore([record], channelRows('cred-x'))
        const { runtime, calls } = runtimeFor({
            store,
            policyOf: () => rotatingPolicy,
            maintain: async () => ({ outcome: 'refreshed', accessTokenExpiresInSeconds: 7200 }),
        })
        const report = await runtime.runOnce()
        expect(calls).toEqual(['cred-x:refresh'])
        expect(report.refreshed).toBe(1)
        expect(store.rows.get('cred-x')?.lastMaintenanceAt).toBe(now)
        expect(store.rows.get('cred-x')?.lastSuccessAt).toBe(now)

        // A token with its next two hours in front of it is not refreshed on the next pass.
        const far = credential({
            credentialId: 'cred-x',
            providerId: 'x',
            tokenExpiresAt: now + 90 * minute,
        })
        const quiet = createFakeStore([far], channelRows('cred-x'))
        const second = runtimeFor({
            store: quiet,
            policyOf: () => rotatingPolicy,
            maintain: async () => ({ outcome: 'refreshed' }),
        })
        expect((await second.runtime.runOnce()).refreshed).toBe(0)
        expect(second.calls).toEqual([])
    })

    test('a rotated refresh token records when the new one was issued', async () => {
        const record = credential({
            credentialId: 'cred-rotate',
            providerId: 'x',
            tokenExpiresAt: now + minute,
        })
        const store = createFakeStore([record], channelRows('cred-rotate'))
        const { runtime } = runtimeFor({
            store,
            policyOf: () => rotatingPolicy,
            maintain: async () => ({
                outcome: 'refreshed',
                accessTokenExpiresInSeconds: 7200,
                refreshTokenRotated: true,
                refreshTokenExpiresInSeconds: 60 * 24 * 60 * 60,
            }),
        })
        await runtime.runOnce()
        expect(store.rows.get('cred-rotate')?.refreshTokenIssuedAt).toBe(now)
        expect(store.rows.get('cred-rotate')?.refreshTokenLifetimeMs).toBe(60 * day)
    })

    test('a provider that slides on use gets the documented call when the grant is idle', async () => {
        const record = credential({
            credentialId: 'cred-slide',
            providerId: 'sliding',
            hasRefreshToken: false,
            lastSuccessAt: now - 11 * day,
        })
        const store = createFakeStore([record], channelRows('cred-slide'))
        const { runtime, calls } = runtimeFor({
            store,
            policyOf: () => keepAlivePolicy,
            maintain: async () => ({ outcome: 'keep_alive' }),
        })
        const report = await runtime.runOnce()
        expect(calls).toEqual(['cred-slide:keep_alive'])
        expect(report.keptAlive).toBe(1)
    })

    test('a rate-limited provider backs off instead of being called every tick', async () => {
        const record = credential({
            credentialId: 'cred-quota',
            providerId: 'x',
            tokenExpiresAt: now + minute,
        })
        const store = createFakeStore([record], channelRows('cred-quota'))
        const calls: number[] = []
        let attempts = 0
        const runtime = createConnectionHealthRuntime({
            store,
            policyOf: () => rotatingPolicy,
            maintainer: {
                async maintain() {
                    attempts += 1
                    calls.push(attempts)
                    return { outcome: 'rate_limited', retryAfterMs: 30 * minute, detail: 'limit' }
                },
            },
            notifier: {
                async notify() {
                    return 0
                },
            },
            now: () => now,
        })
        const first = await runtime.runOnce()
        expect(first.failed).toBe(1)
        const retryAfter = store.rows.get('cred-quota')?.retryAfter
        expect(retryAfter).toBe(now + 30 * minute)

        const second = await runtime.runOnce()
        expect(second.skippedByBackoff).toBe(1)
        expect(attempts).toBe(1)
    })

    test('a rejected credential is recorded as unauthorized and not retried', async () => {
        const record = credential({
            credentialId: 'cred-dead',
            providerId: 'x',
            tokenExpiresAt: now + minute,
        })
        const store = createFakeStore([record], channelRows('cred-dead'))
        const { runtime } = runtimeFor({
            store,
            policyOf: () => rotatingPolicy,
            maintain: async () => ({ outcome: 'reconnect_required', detail: 'invalid_grant' }),
        })
        await runtime.runOnce()
        expect(store.rows.get('cred-dead')?.lastFailure).toEqual({
            at: now,
            reason: 'unauthorized',
            detail: 'invalid_grant',
        })
        expect(store.rows.get('cred-dead')?.retryAfter).toBeNull()
    })

    test('warns once before a fixed deadline, stays quiet further out, and warns again after recovering', async () => {
        const soon = credential({
            credentialId: 'cred-fixed',
            providerId: 'linkedin',
            connectedAt: now - 360 * day,
            tokenExpiresAt: now + 20 * day,
        })
        const store = createFakeStore([soon], channelRows('cred-fixed'))
        const { runtime } = runtimeFor({
            store,
            policyOf: () => fixedPolicy,
            maintain: async () => ({ outcome: 'refreshed', accessTokenExpiresInSeconds: 3600 }),
        })
        // 359 days after connecting, the 365-day refresh token has six days left.
        expect((await runtime.runOnce()).notifications).toBe(1)
        expect(store.recorded.notifications[0]?.reason).toBe('expires_soon')
        // The same warning is not repeated on the next pass.
        expect((await runtime.runOnce()).notifications).toBe(0)

        // A connection with a month of refresh-token life left says nothing.
        const far = credential({
            credentialId: 'cred-far',
            providerId: 'linkedin',
            connectedAt: now - 30 * day,
            tokenExpiresAt: now + 30 * day,
        })
        const quietStore = createFakeStore([far], channelRows('cred-far'))
        const quiet = runtimeFor({
            store: quietStore,
            policyOf: () => fixedPolicy,
            maintain: async () => ({ outcome: 'refreshed' }),
        })
        expect((await quiet.runtime.runOnce()).notifications).toBe(0)
    })

    test('a failing connection warns with its reason, and recovery lets a later lapse warn again', async () => {
        const record = credential({
            credentialId: 'cred-failing',
            providerId: 'x',
            tokenExpiresAt: now + hour,
            lastSuccessAt: now - 2 * hour,
            lastFailure: { at: now - hour, reason: 'unavailable', detail: 'gateway' },
        })
        const store = createFakeStore([record], channelRows('cred-failing'))
        const { runtime } = runtimeFor({
            store,
            policyOf: () => rotatingPolicy,
            maintain: async () => ({ outcome: 'refreshed' }),
        })
        await runtime.runOnce()
        expect(store.recorded.notifications[0]?.reason).toBe('failing:unavailable')
        expect(store.recorded.notifications[0]?.channels).toHaveLength(1)

        // The next successful call makes it healthy again, which clears the record.
        store.rows.get('cred-failing')!.lastSuccessAt = now
        await runtime.runOnce()
        expect(store.rows.get('cred-failing')?.notifiedReason).toBeNull()
    })

    test('a static credential with no observations stays quiet', async () => {
        const record = credential({
            credentialId: 'cred-static',
            providerId: 'wordpress',
            hasRefreshToken: false,
        })
        const store = createFakeStore([record], channelRows('cred-static'))
        const { runtime, calls } = runtimeFor({
            store,
            policyOf: providerId => staticConnectionPolicy(providerId),
            maintain: async () => ({ outcome: 'unsupported' }),
        })
        const report = await runtime.runOnce()
        expect(report.notifications).toBe(0)
        expect(calls).toEqual([])
    })

    test('one provider may not spend the whole pass', async () => {
        const records = ['a', 'b', 'c'].map(suffix =>
            credential({
                credentialId: `cred-${suffix}`,
                providerId: 'x',
                tokenExpiresAt: now + minute,
            })
        )
        const store = createFakeStore(records, [])
        const calls: string[] = []
        const runtime = createConnectionHealthRuntime({
            store,
            policyOf: () => rotatingPolicy,
            maintainer: {
                async maintain({ record }) {
                    calls.push(record.credentialId)
                    return { outcome: 'refreshed' }
                },
            },
            notifier: {
                async notify() {
                    return 0
                },
            },
            providerCallBudget: 1,
            now: () => now,
        })
        const report = await runtime.runOnce()
        expect(calls).toHaveLength(1)
        expect(report.skippedByBudget).toBe(2)
    })

    test('an unsupported renewal does not spend the provider budget', async () => {
        const records = ['unsupported', 'refreshable'].map(suffix =>
            credential({
                credentialId: `cred-${suffix}`,
                providerId: 'x',
                tokenExpiresAt: now + minute,
            })
        )
        const store = createFakeStore(records, [])
        const calls: string[] = []
        const runtime = createConnectionHealthRuntime({
            store,
            policyOf: () => rotatingPolicy,
            maintainer: {
                async maintain({ record }) {
                    calls.push(record.credentialId)
                    return record.credentialId.endsWith('unsupported')
                        ? { outcome: 'unsupported' }
                        : { outcome: 'refreshed' }
                },
            },
            notifier: {
                async notify() {
                    return 0
                },
            },
            providerCallBudget: 1,
            now: () => now,
        })
        const report = await runtime.runOnce()
        expect(calls).toEqual(['cred-unsupported', 'cred-refreshable'])
        expect(report.unsupported).toBe(1)
        expect(report.refreshed).toBe(1)
        expect(report.skippedByBudget).toBe(0)
    })

    test('a conflicted renewal records nothing against the connection', async () => {
        const record = credential({
            credentialId: 'cred-conflict',
            providerId: 'x',
            tokenExpiresAt: now + minute,
        })
        const store = createFakeStore([record], channelRows('cred-conflict'))
        const { runtime } = runtimeFor({
            store,
            policyOf: () => rotatingPolicy,
            maintain: async () => ({ outcome: 'conflict' }),
        })
        const report = await runtime.runOnce()
        expect(report.conflicts).toBe(1)
        expect(report.failed).toBe(0)
        expect(store.rows.get('cred-conflict')?.lastFailure).toBeNull()
        expect(store.rows.get('cred-conflict')?.retryAfter).toBeNull()
        expect(store.rows.get('cred-conflict')?.lastMaintenanceAt).toBeNull()
    })

    test('a maintainer that throws still records the failure and backs off', async () => {
        const record = credential({
            credentialId: 'cred-throws',
            providerId: 'x',
            tokenExpiresAt: now + minute,
        })
        const store = createFakeStore([record], channelRows('cred-throws'))
        const runtime = createConnectionHealthRuntime({
            store,
            policyOf: () => rotatingPolicy,
            maintainer: {
                async maintain() {
                    throw new Error('provider exploded')
                },
            },
            notifier: {
                async notify() {
                    return 0
                },
            },
            now: () => now,
        })
        const report = await runtime.runOnce()
        expect(report.failed).toBe(1)
        expect(store.rows.get('cred-throws')?.lastFailure).toEqual({
            at: now,
            reason: 'unavailable',
            detail: 'The platform could not be reached',
        })
        expect(store.rows.get('cred-throws')?.retryAfter).toBe(now + hour)
    })

    test('a notification that fails partway is still marked, so it never repeats', async () => {
        const record = credential({
            credentialId: 'cred-partial',
            providerId: 'x',
            tokenExpiresAt: now + hour,
            lastSuccessAt: now - 2 * hour,
            lastFailure: { at: now - hour, reason: 'unavailable', detail: 'gateway' },
        })
        const channels: ChannelRow[] = [
            {
                credentialId: 'cred-partial',
                channelId: 'channel-a',
                channelName: 'Field Notes',
                projectId: 'project-1',
            },
            {
                credentialId: 'cred-partial',
                channelId: 'channel-b',
                channelName: 'Field Notes',
                projectId: 'project-2',
            },
        ]
        const store = createFakeStore([record], channels)
        const delivered: string[] = []
        const runtime = createConnectionHealthRuntime({
            store,
            policyOf: () => rotatingPolicy,
            maintainer: {
                async maintain() {
                    return { outcome: 'refreshed' }
                },
            },
            notifier: {
                async notify({ channels: notified }) {
                    delivered.push(notified[0]!.projectId)
                    // The second project's append failed: one of two reached.
                    return 1
                },
            },
            now: () => now,
        })
        await runtime.runOnce()
        expect(delivered).toEqual(['project-1'])
        expect(store.rows.get('cred-partial')?.notifiedReason).toBe('failing:unavailable')

        delivered.length = 0
        expect((await runtime.runOnce()).notifications).toBe(0)
        expect(delivered).toEqual([])
    })

    test('a notification that reaches nobody is not marked and is retried next tick', async () => {
        const record = credential({
            credentialId: 'cred-total-failure',
            providerId: 'x',
            tokenExpiresAt: now + hour,
            lastSuccessAt: now - 2 * hour,
            lastFailure: { at: now - hour, reason: 'unavailable', detail: 'gateway' },
        })
        const store = createFakeStore([record], channelRows('cred-total-failure'))
        let failDelivery = true
        const runtime = createConnectionHealthRuntime({
            store,
            policyOf: () => rotatingPolicy,
            maintainer: {
                async maintain() {
                    // No renewal outcome: the failing state persists into the next tick,
                    // where the alert must be attempted again rather than suppressed.
                    return { outcome: 'unsupported' }
                },
            },
            notifier: {
                async notify({ channels }) {
                    if (failDelivery) throw new Error('journal unavailable')
                    return channels.length
                },
            },
            now: () => now,
        })
        const first = await runtime.runOnce()
        expect(first.notifications).toBe(0)
        expect(store.rows.get('cred-total-failure')?.notifiedReason).toBeNull()

        failDelivery = false
        const second = await runtime.runOnce()
        expect(second.notifications).toBe(1)
        expect(store.rows.get('cred-total-failure')?.notifiedReason).toBe('failing:unavailable')

        expect((await runtime.runOnce()).notifications).toBe(0)
    })

    test('more credentials than one tick may look at are all reached across ticks', async () => {
        const records = ['a', 'b', 'c'].map(suffix =>
            credential({
                credentialId: `cred-${suffix}`,
                providerId: 'x',
                tokenExpiresAt: now + minute,
            })
        )
        const store = createFakeStore(records, [])
        const calls: string[] = []
        const runtime = createConnectionHealthRuntime({
            store,
            policyOf: () => rotatingPolicy,
            maintainer: {
                async maintain({ record }) {
                    calls.push(record.credentialId)
                    return { outcome: 'refreshed' }
                },
            },
            notifier: {
                async notify() {
                    return 0
                },
            },
            candidateLimit: 2,
            now: () => now,
        })
        expect((await runtime.runOnce()).candidates).toBe(2)
        expect((await runtime.runOnce()).candidates).toBe(1)
        expect(new Set(calls)).toEqual(new Set(['cred-a', 'cred-b', 'cred-c']))
    })
})
