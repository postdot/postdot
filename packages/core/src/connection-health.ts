/**
 * How healthy a channel's connection to its platform is, and what keeps it that way.
 *
 * Three facts decide whether a channel still works: when the access token expires, when the
 * refresh token expires (only some providers say), and whether the last call the provider saw
 * succeeded. The documented lifetimes for each provider live in that provider's own module; this
 * file is provider neutral and turns a declaration plus what the database remembers into a state
 * a person can act on.
 *
 * The distinction that matters for a background job: refreshing a token before it expires keeps
 * a grant alive for almost every provider, while an ordinary authenticated call keeps it alive
 * only where the provider documents sliding expiry on use. A provider that documents the second
 * declares a keep-alive call; one that does not leaves it null, and the runtime then refreshes
 * instead of pinging.
 */

const minuteMs = 60 * 1000
const hourMs = 60 * minuteMs
const dayMs = 24 * hourMs

/**
 * How long before an unavoidable deadline a person is told about it. A week is enough notice to
 * reconnect a channel inside a normal working week, and short enough that the warning still
 * means something when it arrives.
 */
export const connectionAttentionLeadMs = 7 * dayMs

/** A token inside this margin is refreshed ahead of time rather than after it fails. */
export const minimumRefreshAheadMs = 10 * minuteMs

/** The share of an access token's lifetime spent before it is renewed: two thirds used. */
export const refreshAheadShare = 1 / 3

export const connectionHealthStates = [
    'healthy',
    'expires_soon',
    'reconnect_required',
    'failing',
] as const
export type ConnectionHealthState = (typeof connectionHealthStates)[number]

/**
 * Why a call failed, in the three shapes a person can act on. `unauthorized` means the platform
 * rejected the credential itself and only a reconnect helps; `quota` means the platform is
 * limiting calls and waiting helps; `unavailable` is the platform or the network.
 */
export const connectionFailureReasons = ['unauthorized', 'quota', 'unavailable'] as const
export type ConnectionFailureReason = (typeof connectionFailureReasons)[number]

/**
 * How a credential is renewed. `refresh_token` needs a stored refresh token; `access_token` is
 * the Meta shape, where the long-lived token refreshes itself; `none` cannot be renewed.
 */
export type ConnectionRefreshKind = 'refresh_token' | 'access_token' | 'none'

export interface ConnectionQuota {
    readonly remaining: number
    readonly limit: number | null
    readonly resetsAt: number | null
}

export interface ConnectionFailure {
    readonly at: number
    readonly reason: ConnectionFailureReason
    /** What the provider answered, short enough to show. */
    readonly detail: string | null
}

/**
 * How one provider's grant behaves, as its own documentation describes it. `null` means the
 * provider does not document the fact, never that Postdot guessed.
 */
export interface ProviderConnectionPolicy {
    readonly providerId: string
    readonly refresh: ConnectionRefreshKind
    /** Lifetime of an access token, for scheduling the refresh ahead of its expiry. */
    readonly accessTokenLifetimeMs: number | null
    /** Lifetime of a refresh token from the moment it was last issued, or null when it has none. */
    readonly refreshTokenLifetimeMs: number | null
    /** True when a refresh returns a new refresh token that replaces the presented one. */
    readonly refreshTokenRotates: boolean
    /** True when refreshing the token extends the grant, as Meta, Google and Pinterest document. */
    readonly refreshExtendsGrant: boolean
    /**
     * The longest a working grant may go untouched before it needs a refresh to stay alive, when
     * the provider documents an inactivity rule (Google revokes a refresh token unused for six
     * months, AT Protocol sessions end after two weeks). Null when idleness is harmless.
     */
    readonly maximumIdleMs: number | null
    /**
     * The documented cheapest authenticated call that counts as use, when the provider extends
     * the grant on use rather than on refresh. Null everywhere the provider slides on refresh.
     */
    readonly keepAlive: { readonly call: string } | null
}

/** A provider whose credential does not expire on its own: an app token or an API key. */
export function staticConnectionPolicy(providerId: string): ProviderConnectionPolicy {
    return {
        providerId,
        refresh: 'none',
        accessTokenLifetimeMs: null,
        refreshTokenLifetimeMs: null,
        refreshTokenRotates: false,
        refreshExtendsGrant: false,
        maximumIdleMs: null,
        keepAlive: null,
    }
}

/** What the database remembers about one connection, before any judgement is applied. */
export interface ConnectionHealthFacts {
    readonly providerId: string
    /** The stored credential state. A manual or unconnected channel has none. */
    readonly connectionState: 'active' | 'reconnect_required' | 'revoked' | 'none'
    readonly hasRefreshToken: boolean
    /** When the credential was first stored, the anchor for a documented fixed lifetime. */
    readonly connectedAt: number
    readonly tokenExpiresAt: number | null
    /** When the current refresh token was issued, when the provider reports it. */
    readonly refreshTokenIssuedAt: number | null
    /**
     * What the provider reported for the refresh token's own lifetime, when it says so at issue
     * time (TikTok's `refresh_expires_in`). Overrides the policy's documented number.
     */
    readonly refreshTokenLifetimeMs: number | null
    readonly lastSuccessAt: number | null
    readonly lastFailure: ConnectionFailure | null
    readonly quota: ConnectionQuota | null
}

export interface ConnectionHealth {
    readonly state: ConnectionHealthState
    readonly providerId: string
    readonly tokenExpiresAt: number | null
    readonly refreshTokenExpiresAt: number | null
    readonly lastSuccessAt: number | null
    readonly lastFailure: ConnectionFailure | null
    readonly quota: ConnectionQuota | null
    /**
     * The instant this connection stops working unless a person reconnects it, when no background
     * call can move that deadline. Null when refreshing keeps it alive.
     */
    readonly reconnectAt: number | null
}

function refreshTokenLifetime(
    facts: ConnectionHealthFacts,
    policy: ProviderConnectionPolicy
): number | null {
    return facts.refreshTokenLifetimeMs ?? policy.refreshTokenLifetimeMs
}

/**
 * When the connection's own deadline falls, ignoring activity: the fixed refresh-token lifetime
 * (LinkedIn's 365 days) or, for a credential without refresh tokens, the access token itself.
 */
export function connectionDeadline(
    facts: ConnectionHealthFacts,
    policy: ProviderConnectionPolicy
): number | null {
    if (policy.refresh === 'refresh_token' && facts.hasRefreshToken) {
        const lifetime = refreshTokenLifetime(facts, policy)
        // A provider that documents no refresh-token lifetime cannot be given a deadline: its
        // warning would be a guess.
        return lifetime === null
            ? null
            : (facts.refreshTokenIssuedAt ?? facts.connectedAt) + lifetime
    }
    if (policy.refresh === 'access_token') return null
    return facts.tokenExpiresAt
}

/**
 * Whether refreshing the credential keeps the deadline moving. A refresh token that rotates or a
 * grant the provider documents as extended on refresh survives indefinitely; a fixed lifetime
 * that refreshing does not reset does not.
 */
export function connectionRenewable(
    policy: ProviderConnectionPolicy,
    facts: ConnectionHealthFacts
): boolean {
    if (policy.refresh === 'none') return false
    if (policy.refresh === 'access_token') return true
    if (!facts.hasRefreshToken) return false
    return (
        policy.refreshTokenLifetimeMs === null ||
        policy.refreshTokenRotates ||
        policy.refreshExtendsGrant
    )
}

/**
 * The state a person sees. Order matters: a rejected credential outranks a deadline, which
 * outranks a recent failure, which outranks everything being fine.
 */
export function describeConnectionHealth(
    facts: ConnectionHealthFacts,
    policy: ProviderConnectionPolicy,
    now: number
): ConnectionHealth | null {
    if (facts.connectionState === 'none') return null

    const deadline = connectionDeadline(facts, policy)
    const reconnectAt = connectionRenewable(policy, facts) ? null : deadline
    const reconnectDue = reconnectAt !== null && reconnectAt <= now + connectionAttentionLeadMs
    const tokenExpiringSoon =
        facts.tokenExpiresAt !== null &&
        facts.tokenExpiresAt <= now + connectionAttentionLeadMs &&
        policy.refresh === 'none'

    // A rejected credential outranks a deadline. A rejection later proven wrong by a
    // successful call is history, exactly like any other failure: the success is newer.
    const rejected =
        facts.connectionState === 'revoked' ||
        facts.connectionState === 'reconnect_required' ||
        (facts.lastFailure?.reason === 'unauthorized' &&
            (facts.lastSuccessAt === null || facts.lastFailure.at > facts.lastSuccessAt))

    const failing =
        facts.lastFailure !== null &&
        facts.lastFailure.reason !== 'unauthorized' &&
        (facts.lastSuccessAt === null || facts.lastFailure.at > facts.lastSuccessAt)

    const state: ConnectionHealthState = rejected
        ? 'reconnect_required'
        : reconnectDue || tokenExpiringSoon
          ? 'expires_soon'
          : failing
            ? 'failing'
            : 'healthy'

    return {
        state,
        providerId: facts.providerId,
        tokenExpiresAt: facts.tokenExpiresAt,
        refreshTokenExpiresAt: connectionRefreshTokenExpiresAt(facts, policy),
        lastSuccessAt: facts.lastSuccessAt,
        lastFailure: facts.lastFailure,
        quota: facts.quota,
        reconnectAt,
    }
}

export function connectionRefreshTokenExpiresAt(
    facts: ConnectionHealthFacts,
    policy: ProviderConnectionPolicy
): number | null {
    if (policy.refresh !== 'refresh_token' || !facts.hasRefreshToken) return null
    const lifetime = refreshTokenLifetime(facts, policy)
    if (lifetime === null) return null
    return (facts.refreshTokenIssuedAt ?? facts.connectedAt) + lifetime
}

/** True when the state is worth a personal alert; a healthy connection stays quiet. */
export function connectionHealthNeedsAttention(health: ConnectionHealth): boolean {
    return health.state !== 'healthy'
}

/**
 * Why a personal alert would fire, as the key that keeps it to one per reason per connection.
 * Null means nothing to say.
 */
export function connectionAttentionReason(health: ConnectionHealth): string | null {
    if (health.state === 'reconnect_required') return 'reconnect_required'
    if (health.state === 'expires_soon') return 'expires_soon'
    if (health.state === 'failing') return `failing:${health.lastFailure?.reason ?? 'unavailable'}`
    return null
}

export type ConnectionMaintenance =
    | { readonly kind: 'refresh'; readonly because: 'expiring' | 'idle' }
    | { readonly kind: 'keep_alive'; readonly call: string }

/**
 * What the background job should do for one connection now, or null to do nothing.
 *
 * Refreshing comes first because it is the tool that works almost everywhere. A refresh is due
 * when the access token is two thirds spent, or when the provider documents an inactivity rule
 * and the grant has gone untouched for most of it. A keep-alive call is due only for a provider
 * that declares one, never instead of a refresh.
 */
export function connectionMaintenanceDue(input: {
    readonly facts: ConnectionHealthFacts
    readonly policy: ProviderConnectionPolicy
    readonly now: number
    /** The last time Postdot used this grant, refresh or call. */
    readonly lastUsedAt: number | null
    /** No call is made before this instant (backoff after a failure). */
    readonly retryAfter: number | null
}): ConnectionMaintenance | null {
    const { facts, policy, now } = input
    if (facts.connectionState !== 'active') return null
    // A grant the platform rejected is never retried automatically: only a reconnect (or a
    // successful publication proving the rejection stale) reopens it. Without this gate the
    // retry clock for `unauthorized` is null by design, and the job would call every tick.
    if (
        facts.lastFailure?.reason === 'unauthorized' &&
        (facts.lastSuccessAt === null || facts.lastFailure.at > facts.lastSuccessAt)
    )
        return null
    if (input.retryAfter !== null && input.retryAfter > now) return null

    const canRefresh =
        policy.refresh === 'access_token' ||
        (policy.refresh === 'refresh_token' && facts.hasRefreshToken)
    if (canRefresh) {
        if (facts.tokenExpiresAt !== null) {
            const lifetime = policy.accessTokenLifetimeMs
            const margin =
                lifetime === null
                    ? minimumRefreshAheadMs
                    : Math.max(minimumRefreshAheadMs, Math.floor(lifetime * refreshAheadShare))
            if (facts.tokenExpiresAt - now <= margin)
                return { kind: 'refresh', because: 'expiring' }
        }
        if (policy.maximumIdleMs !== null) {
            const lastUsedAt = input.lastUsedAt ?? facts.lastSuccessAt
            if (
                lastUsedAt === null ||
                now - lastUsedAt >= idleMaintenanceIntervalMs(policy.maximumIdleMs)
            ) {
                return { kind: 'refresh', because: 'idle' }
            }
        }
        return null
    }

    if (policy.keepAlive !== null && policy.maximumIdleMs !== null) {
        const lastUsedAt = input.lastUsedAt ?? facts.lastSuccessAt
        if (
            lastUsedAt === null ||
            now - lastUsedAt >= idleMaintenanceIntervalMs(policy.maximumIdleMs)
        ) {
            return { kind: 'keep_alive', call: policy.keepAlive.call }
        }
    }
    return null
}

/** Refresh inside the documented idle window with room to afford a missed attempt. */
export function idleMaintenanceIntervalMs(maximumIdleMs: number): number {
    return Math.max(minimumRefreshAheadMs, Math.floor(maximumIdleMs / 3))
}

/**
 * How long to wait after a failure before trying again. `unauthorized` is not retried at all: the
 * credential is gone and only a person can bring it back. A quota answer waits for the provider's
 * own reset, and an unavailable platform is retried within the hour.
 */
export function connectionRetryDelayMs(
    reason: ConnectionFailureReason,
    retryAfterMs: number | null
): number | null {
    if (reason === 'unauthorized') return null
    if (reason === 'quota') {
        return retryAfterMs === null ? 6 * hourMs : Math.max(retryAfterMs, minuteMs)
    }
    return retryAfterMs === null ? hourMs : Math.max(retryAfterMs, minuteMs)
}
