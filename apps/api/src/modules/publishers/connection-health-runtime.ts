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
 * connection that recovers clears the record so a later lapse can warn again. A credential the
 * maintainer marks reconnect-required leaves the active candidates in that same tick, so the
 * runtime alerts from the rejection it just recorded, and sweeps undelivered reconnect alerts
 * every tick until one lands. An alert that reached nobody is never marked notified: the next
 * pass retries it instead of losing it silently.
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
        /**
         * The renewal lost the revision race: the stored grant changed while the provider
         * call was in flight (a concurrent refresh, or a reconnect). Benign by construction:
         * the newer grant is the one that counts, so the runtime records nothing against it.
         */
        | 'conflict'
    /** Lifetime the provider reported for the new access token, when it says so. */
    readonly accessTokenExpiresInSeconds?: number | null
    /** Lifetime the provider reported for the new refresh token, when it says so. */
    readonly refreshTokenExpiresInSeconds?: number | null
    /** True when the provider replaced the refresh token with a new one. */
    readonly refreshTokenRotated?: boolean
    readonly detail?: string | null
    readonly retryAfterMs?: number | null
    readonly quota?: ConnectionQuota | null
    /**
     * The credential revision the maintainer's own mutation committed, when it made one
     * (a token replacement, or the reconnect-required mark). The runtime guards its health
     * writes with this revision: the mutation already moved the credential past the
     * snapshot's revision, so guarding with the snapshot would silently skip the writes.
     * `null` means the mutation lost its race to a concurrent reconnect or revoke, and the
     * outcome belongs to the superseded grant: the runtime records and alerts nothing.
     * Absent means the maintainer changed no credential (a purely local verdict), and the
     * snapshot revision guards as before.
     */
    readonly credentialRevision?: number | null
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
    /**
     * Attempts every project and resolves how many the alert reached. A partial delivery
     * resolves its count (the runtime marks the alert notified, so a retry would not
     * duplicate the projects that received it); reaching nobody throws, and the runtime
     * leaves the alert unmarked so a later pass retries it whole.
     */
    notify(input: {
        readonly record: ConnectionMaintenanceRecord
        readonly channels: readonly ConnectionChannelProject[]
        readonly health: ConnectionHealth
        readonly reason: string
        readonly at: number
    }): Promise<number>
}

export interface ConnectionHealthRuntimeOptions {
    readonly store: Pick<
        ConnectionHealthStore,
        | 'listMaintenanceCandidates'
        | 'countMaintenanceCandidates'
        | 'listReconnectCandidates'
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
    readonly conflicts: number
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
    let tick = 0

    async function notifyIfNeeded(input: {
        record: ConnectionMaintenanceRecord
        health: ConnectionHealth
        at: number
    }): Promise<{
        readonly notified: boolean
        readonly reason: string | null
        /** True when a delivery was attempted this call (the notifier was invoked). */
        readonly attempted: boolean
    }> {
        const reason = connectionAttentionReason(input.health)
        if (reason === null) {
            // Recovered: forget the last alert so a later lapse can warn again.
            if (input.record.notifiedReason !== null) {
                await options.store.clearConnectionNotification(
                    input.record.credentialId,
                    input.record.revision
                )
            }
            return { notified: false, reason: null, attempted: false }
        }
        if (input.record.notifiedReason === reason)
            return { notified: false, reason, attempted: false }
        const channels = await options.store.listChannelProjectsForCredential(
            input.record.credentialId
        )
        if (channels.length === 0) return { notified: false, reason, attempted: false }
        let delivered: number | undefined
        let failure: unknown
        try {
            delivered = await options.notifier.notify({
                record: input.record,
                channels,
                health: input.health,
                reason,
                at: input.at,
            })
        } catch (error) {
            failure = error
        }
        const reached =
            typeof delivered === 'number' ? delivered : failure === undefined ? channels.length : 0
        if (reached <= 0) {
            // Nobody received the alert: leave it unmarked so a later pass retries it.
            // Marking here would suppress every retry, and for a credential that just
            // left the active candidates there would be no later pass at all.
            options.onError?.(
                failure ??
                    new Error(`Connection alert for ${input.record.providerId} reached no project`),
                { provider: input.record.providerId }
            )
            return { notified: false, reason, attempted: true }
        }
        // At least one project received the alert. Marking it notified is what keeps the
        // next pass from duplicating those projects; a project the delivery missed loses
        // this one alert rather than repeating it to everyone.
        await options.store.markConnectionNotified({
            credentialId: input.record.credentialId,
            at: input.at,
            reason,
            expectedRevision: input.record.revision,
        })
        if (failure !== undefined) {
            options.onError?.(failure, { provider: input.record.providerId })
        } else if (reached < channels.length) {
            options.onError?.(
                new Error(
                    `Connection alert for ${input.record.providerId} reached ${reached} of ${channels.length} projects`
                ),
                { provider: input.record.providerId }
            )
        }
        return { notified: true, reason, attempted: true }
    }

    async function runOnce(): Promise<ConnectionHealthReport> {
        const at = now()
        // More credentials than one tick may look at: rotate the window each tick so every
        // credential is reached within a bounded number of ticks instead of the oldest
        // `candidateLimit` credentials holding every pass. At or below the limit there is one window.
        const total = await options.store.countMaintenanceCandidates()
        const offset = total > candidateLimit ? (tick * candidateLimit) % total : 0
        tick += 1
        const candidates = await options.store.listMaintenanceCandidates(candidateLimit, offset)
        const perProvider = new Map<string, number>()
        // Alerts already attempted this tick: the reconnect sweep must not immediately
        // retry a delivery that just failed in the same pass (the next tick will).
        const attemptedAlerts = new Set<string>()
        let attention = 0
        let refreshed = 0
        let keptAlive = 0
        let unsupported = 0
        let conflicts = 0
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
            let alertedReason: string | null = null
            try {
                const alerted = await notifyIfNeeded({ record, health, at })
                if (alerted.attempted) attemptedAlerts.add(record.credentialId)
                if (alerted.notified) {
                    notifications += 1
                    alertedReason = alerted.reason
                }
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

            try {
                const result = await options.maintainer.maintain({
                    record,
                    maintenance: due,
                    policy,
                })
                // An unsupported renewal made no provider call, so it must not spend the
                // provider's budget: credentials this job can renew keep their share.
                if (result.outcome !== 'unsupported') perProvider.set(record.providerId, calls + 1)
                if (result.outcome === 'refreshed' || result.outcome === 'keep_alive') {
                    // Guard with the revision the renewal itself committed: the snapshot's
                    // revision is already superseded by the replacement, and rereading the
                    // latest revision here would claim a grant a concurrent reconnect owns.
                    const guardRevision =
                        typeof result.credentialRevision === 'number'
                            ? result.credentialRevision
                            : record.revision
                    await options.store.recordMaintenance({
                        credentialId: record.credentialId,
                        at,
                        refreshTokenIssuedAt: result.refreshTokenRotated === true ? at : null,
                        refreshTokenLifetimeMs:
                            result.refreshTokenExpiresInSeconds === undefined ||
                            result.refreshTokenExpiresInSeconds === null
                                ? null
                                : result.refreshTokenExpiresInSeconds * 1000,
                        expectedRevision: guardRevision,
                    })
                    // A completed call also proves the grant works, and carries the quota.
                    await options.store.recordConnectionSuccess({
                        credentialId: record.credentialId,
                        at,
                        quota: result.quota ?? null,
                        expectedRevision: guardRevision,
                    })
                    if (result.outcome === 'refreshed') refreshed += 1
                    else keptAlive += 1
                } else if (result.outcome === 'unsupported') {
                    unsupported += 1
                } else if (result.outcome === 'conflict') {
                    // Another writer renewed or reconnected the grant first. Nothing about
                    // the stored grant changed for the worse, so nothing is recorded.
                    conflicts += 1
                } else if (result.outcome === 'reconnect_required') {
                    if (result.credentialRevision === null) {
                        // The maintainer's mark lost its race to a concurrent reconnect or
                        // revoke: the rejection was of the superseded grant, so recording
                        // or alerting on it would poison the grant now stored.
                        conflicts += 1
                    } else {
                        failed += 1
                        const guardRevision =
                            typeof result.credentialRevision === 'number'
                                ? result.credentialRevision
                                : record.revision
                        const detail = result.detail ?? 'The platform rejected the credential'
                        const applied = await options.store.recordConnectionFailure({
                            credentialId: record.credentialId,
                            at,
                            reason: 'unauthorized',
                            detail,
                            retryAfter: null,
                            expectedRevision: guardRevision,
                        })
                        if (applied) {
                            // Alert from the rejection just recorded, in this same tick:
                            // the maintainer's mark may have moved the credential out of
                            // the active candidates, so no later pass would see it again.
                            // A total delivery failure stays unmarked here and is retried
                            // by the reconnect sweep below on the next tick.
                            const postRecord: ConnectionMaintenanceRecord = {
                                ...record,
                                revision: guardRevision,
                                notifiedReason: alertedReason ?? record.notifiedReason,
                                lastFailure: { at, reason: 'unauthorized', detail },
                            }
                            const postHealth = describeConnectionHealth(
                                connectionHealthFacts(postRecord, policy),
                                policy,
                                at
                            )
                            if (postHealth !== null) {
                                const post = await notifyIfNeeded({
                                    record: postRecord,
                                    health: postHealth,
                                    at,
                                }).catch((error: unknown) => {
                                    options.onError?.(error, { provider: record.providerId })
                                    return { notified: false, reason: null, attempted: true }
                                })
                                if (post.attempted) attemptedAlerts.add(record.credentialId)
                                if (post.notified) notifications += 1
                            }
                        }
                    }
                } else {
                    failed += 1
                    const reason = result.outcome === 'rate_limited' ? 'quota' : 'unavailable'
                    const delay = connectionRetryDelayMs(reason, result.retryAfterMs ?? null)
                    await options.store.recordMaintenanceFailure({
                        credentialId: record.credentialId,
                        at,
                        retryAfter: at + (delay ?? 60 * 60 * 1000),
                        expectedRevision: record.revision,
                    })
                    await options.store.recordConnectionFailure({
                        credentialId: record.credentialId,
                        at,
                        reason,
                        detail: result.detail ?? null,
                        retryAfter: delay === null ? null : at + delay,
                        expectedRevision: record.revision,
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
                        expectedRevision: record.revision,
                    })
                    // A thrown maintainer error is still an observed failure: without this
                    // the connection stayed "healthy" with only a backoff to show for it,
                    // and no alert ever fired.
                    await options.store.recordConnectionFailure({
                        credentialId: record.credentialId,
                        at,
                        reason: 'unavailable',
                        detail: 'The platform could not be reached',
                        retryAfter: at + delay,
                        expectedRevision: record.revision,
                    })
                } catch {
                    // A failing write must not stop the rest of the pass.
                }
            }
        }

        // Credentials marked reconnect-required are no longer maintenance candidates, so
        // an alert whose delivery failed outright (or a rejection recorded by a
        // publication rather than this pass) would never be retried there. Sweep the
        // undelivered ones: each tick attempts them until one delivery lands.
        const reconnectCandidates = await options.store.listReconnectCandidates(candidateLimit, 0)
        for (const record of reconnectCandidates) {
            if (attemptedAlerts.has(record.credentialId)) continue
            try {
                const reconnectPolicy = options.policyOf(record.providerId)
                const health = describeConnectionHealth(
                    {
                        ...connectionHealthFacts(record, reconnectPolicy),
                        connectionState: 'reconnect_required',
                    },
                    reconnectPolicy,
                    at
                )
                if (health === null) continue
                if (connectionHealthNeedsAttention(health)) attention += 1
                const alerted = await notifyIfNeeded({ record, health, at })
                if (alerted.notified) notifications += 1
            } catch (error) {
                options.onError?.(error, { provider: record.providerId })
            }
        }

        return {
            ranAt: at,
            candidates: candidates.length,
            attention,
            refreshed,
            keptAlive,
            unsupported,
            conflicts,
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
            const runInBackground = () => {
                if (!started) return
                void this.runOnce().catch(error => options.onError?.(error, {}))
            }
            runInBackground()
            timer = setInterval(runInBackground, intervalMs)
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
