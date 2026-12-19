import {
    connectionAttentionReason,
    connectionHealthNeedsAttention,
    connectionMaintenanceDue,
    connectionRetryDelayMs,
    describeConnectionHealth,
    type ConnectionHealth,
    type ConnectionHealthFacts,
    type ConnectionMaintenance,
    type ConnectionQuota,
    type ProviderConnectionPolicy,
} from '@postdot/core'
import type {
    ConnectionChannelProject,
    ConnectionHealthStore,
    ConnectionMaintenanceRecord,
} from '@postdot/db'

/**
 * Connection health: notice a channel is about to break, and stop it breaking where a documented
 * call can prevent it.
 *
 * The runtime reads every active credential once per tick, decides from that provider's declared
 * policy whether a refresh is due, and asks the maintainer to do it. Two rules keep it from
 * spamming: a per-provider call budget inside a tick, and a backoff written to the database after
 * a failure, so a limping provider is left alone instead of being hammered every wakeup.
 *
 * It also speaks to people: an expiring or failing connection raises a personal notification once
 * per reason, through the same kinds, preferences and delivery queue as every other alert. A
 * connection that recovers clears the record so a later lapse can warn again.
 *
 * Leader-only, like every other background runtime: a second instance serves HTTP and does nothing
 * here.
 */

export interface ConnectionMaintenanceOutcome {
    readonly outcome:
        | 'refreshed'
        | 'keep_alive'
        | 'unsupported'
        | 'reconnect_required'
        | 'rate_limited'
        | 'failed'
    /** Lifetime the provider reported for the new access token, when it says so. */
    readonly accessTokenExpiresInSeconds?: number | null
    /** Lifetime the provider reported for the new refresh token, when it says so. */
    readonly refreshTokenExpiresInSeconds?: number | null
    /** True when the provider replaced the refresh token with a new one. */
    readonly refreshTokenRotated?: boolean
    readonly detail?: string | null
    readonly retryAfterMs?: number | null
    readonly quota?: ConnectionQuota | null
}

export interface ConnectionMaintainer {
    maintain(input: {
        readonly record: ConnectionMaintenanceRecord
        readonly maintenance: ConnectionMaintenance
        readonly policy: ProviderConnectionPolicy
        readonly signal?: AbortSignal
    }): Promise<ConnectionMaintenanceOutcome>
}

/** How a connection that needs a person reaches them. */
export interface ConnectionAttentionNotifier {
    notify(input: {
        readonly record: ConnectionMaintenanceRecord
        readonly channels: readonly ConnectionChannelProject[]
        readonly health: ConnectionHealth
        readonly reason: string
        readonly at: number
    }): Promise<void>
}

export interface ConnectionHealthRuntimeOptions {
    readonly store: Pick<
        ConnectionHealthStore,
        | 'listMaintenanceCandidates'
        | 'listChannelProjectsForCredential'
        | 'recordConnectionSuccess'
        | 'recordConnectionFailure'
        | 'recordMaintenance'
        | 'recordMaintenanceFailure'
        | 'markConnectionNotified'
        | 'clearConnectionNotification'
    >
    readonly policyOf: (providerId: string) => ProviderConnectionPolicy
    readonly maintainer: ConnectionMaintainer
    readonly notifier: ConnectionAttentionNotifier
    readonly now?: () => number
    readonly intervalMs?: number
    /** Provider calls one tick may make, per provider. */
    readonly providerCallBudget?: number
    /** Connections one tick may look at. */
    readonly candidateLimit?: number
    readonly onError?: (error: unknown, context: { readonly provider?: string }) => void
}

export interface ConnectionHealthReport {
    readonly ranAt: number
    readonly candidates: number
    /** Connections whose state needs a person. */
    readonly attention: number
    readonly refreshed: number
    readonly keptAlive: number
    readonly unsupported: number
    readonly failed: number
    readonly skippedByBackoff: number
    readonly skippedByBudget: number
    readonly notifications: number
    readonly providers: readonly {
        readonly provider: string
        readonly calls: number
    }[]
}

export function connectionHealthFacts(
    record: ConnectionMaintenanceRecord,
    policy: ProviderConnectionPolicy
): ConnectionHealthFacts {
    return {
        providerId: record.providerId,
        connectionState: 'active',
        hasRefreshToken: record.hasRefreshToken,
        connectedAt: record.connectedAt,
        tokenExpiresAt: record.tokenExpiresAt,
        refreshTokenIssuedAt: record.refreshTokenIssuedAt,
        // A lifetime the provider reported at issue time outlives the policy's documented number.
        refreshTokenLifetimeMs: record.refreshTokenLifetimeMs ?? policy.refreshTokenLifetimeMs,
        lastSuccessAt: record.lastSuccessAt,
        lastFailure: record.lastFailure,
        quota: record.quota,
    }
}

export function createConnectionHealthRuntime(options: ConnectionHealthRuntimeOptions) {
    const now = options.now ?? Date.now
    const intervalMs = options.intervalMs ?? 10 * 60 * 1000
    const providerCallBudget = options.providerCallBudget ?? 10
    const candidateLimit = options.candidateLimit ?? 500

    let timer: ReturnType<typeof setInterval> | undefined
    let running: Promise<ConnectionHealthReport> | undefined
    let started = false

    async function notifyIfNeeded(input: {
        record: ConnectionMaintenanceRecord
        health: ConnectionHealth
        at: number
    }): Promise<number> {
        const reason = connectionAttentionReason(input.health)
        if (reason === null) {
            // Recovered: forget the last alert so a later lapse can warn again.
            if (input.record.notifiedReason !== null) {
                await options.store.clearConnectionNotification(input.record.credentialId)
            }
            return 0
        }
        if (input.record.notifiedReason === reason) return 0
        const channels = await options.store.listChannelProjectsForCredential(
            input.record.credentialId
        )
        if (channels.length === 0) return 0
        await options.notifier.notify({
            record: input.record,
            channels,
            health: input.health,
            reason,
            at: input.at,
        })
        await options.store.markConnectionNotified({
            credentialId: input.record.credentialId,
            at: input.at,
            reason,
        })
        return 1
    }

    async function runOnce(): Promise<ConnectionHealthReport> {
        const at = now()
        const candidates = await options.store.listMaintenanceCandidates(candidateLimit)
        const perProvider = new Map<string, number>()
        let attention = 0
        let refreshed = 0
        let keptAlive = 0
        let unsupported = 0
        let failed = 0
        let skippedByBackoff = 0
        let skippedByBudget = 0
        let notifications = 0

        for (const record of candidates) {
            const policy = options.policyOf(record.providerId)
            const facts = connectionHealthFacts(record, policy)
            const health = describeConnectionHealth(facts, policy, at)
            if (health === null) continue
            if (connectionHealthNeedsAttention(health)) attention += 1
            try {
                notifications += await notifyIfNeeded({ record, health, at })
            } catch (error) {
                options.onError?.(error, { provider: record.providerId })
            }

            const lastUsedAt = record.lastMaintenanceAt ?? record.lastSuccessAt
            const due = connectionMaintenanceDue({
                facts,
                policy,
                now: at,
                lastUsedAt,
                retryAfter: record.retryAfter,
            })
            if (due === null) {
                if (record.retryAfter !== null && record.retryAfter > at) skippedByBackoff += 1
                continue
            }

            const calls = perProvider.get(record.providerId) ?? 0
            if (calls >= providerCallBudget) {
                skippedByBudget += 1
                continue
            }
            perProvider.set(record.providerId, calls + 1)

            try {
                const result = await options.maintainer.maintain({
                    record,
                    maintenance: due,
                    policy,
                })
                if (result.outcome === 'refreshed' || result.outcome === 'keep_alive') {
                    await options.store.recordMaintenance({
                        credentialId: record.credentialId,
                        at,
                        refreshTokenIssuedAt: result.refreshTokenRotated === true ? at : null,
                        refreshTokenLifetimeMs:
                            result.refreshTokenExpiresInSeconds === undefined ||
                            result.refreshTokenExpiresInSeconds === null
                                ? null
                                : result.refreshTokenExpiresInSeconds * 1000,
                    })
                    // A completed call also proves the grant works, and carries the quota.
                    await options.store.recordConnectionSuccess({
                        credentialId: record.credentialId,
                        at,
                        quota: result.quota ?? null,
                    })
                    if (result.outcome === 'refreshed') refreshed += 1
                    else keptAlive += 1
                } else if (result.outcome === 'unsupported') {
                    unsupported += 1
                } else if (result.outcome === 'reconnect_required') {
                    failed += 1
                    await options.store.recordConnectionFailure({
                        credentialId: record.credentialId,
                        at,
                        reason: 'unauthorized',
                        detail: result.detail ?? 'The platform rejected the credential',
                        retryAfter: null,
                    })
                } else {
                    failed += 1
                    const reason = result.outcome === 'rate_limited' ? 'quota' : 'unavailable'
                    const delay = connectionRetryDelayMs(reason, result.retryAfterMs ?? null)
                    await options.store.recordMaintenanceFailure({
                        credentialId: record.credentialId,
                        at,
                        retryAfter: at + (delay ?? 60 * 60 * 1000),
                    })
                    await options.store.recordConnectionFailure({
                        credentialId: record.credentialId,
                        at,
                        reason,
                        detail: result.detail ?? null,
                        retryAfter: delay === null ? null : at + delay,
                    })
                }
            } catch (error) {
                failed += 1
                options.onError?.(error, { provider: record.providerId })
                const delay = connectionRetryDelayMs('unavailable', null) ?? 60 * 60 * 1000
                try {
                    await options.store.recordMaintenanceFailure({
                        credentialId: record.credentialId,
                        at,
                        retryAfter: at + delay,
                    })
                } catch {
                    // A failing write must not stop the rest of the pass.
                }
            }
        }

        return {
            ranAt: at,
            candidates: candidates.length,
            attention,
            refreshed,
            keptAlive,
            unsupported,
            failed,
            skippedByBackoff,
            skippedByBudget,
            notifications,
            providers: [...perProvider.entries()].map(([provider, calls]) => ({ provider, calls })),
        }
    }

    return {
        /** One pass, awaited; the tests and the CLI call this directly. */
        async runOnce(): Promise<ConnectionHealthReport> {
            if (running !== undefined) return running
            running = runOnce().finally(() => {
                running = undefined
            })
            return running
        },

        start() {
            if (started) return
            started = true
            void this.runOnce()
            timer = setInterval(() => {
                if (!started) return
                void this.runOnce()
            }, intervalMs)
            timer.unref?.()
        },

        async stop() {
            started = false
            if (timer !== undefined) clearInterval(timer)
            timer = undefined
            await running
        },
    }
}

export type ConnectionHealthRuntime = ReturnType<typeof createConnectionHealthRuntime>
