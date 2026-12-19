import { describe, expect, test } from 'bun:test'

import {
    connectionAttentionReason,
    connectionMaintenanceDue,
    connectionRetryDelayMs,
    describeConnectionHealth,
    staticConnectionPolicy,
    type ConnectionHealthFacts,
    type ProviderConnectionPolicy,
} from './connection-health'

const minute = 60 * 1000
const hour = 60 * minute
const day = 24 * hour
const now = 1_800_000_000_000

const linkedin: ProviderConnectionPolicy = {
    providerId: 'linkedin',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 60 * day,
    refreshTokenLifetimeMs: 365 * day,
    refreshTokenRotates: false,
    refreshExtendsGrant: false,
    maximumIdleMs: null,
    keepAlive: null,
}

const x: ProviderConnectionPolicy = {
    providerId: 'x',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 2 * hour,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}

const instagram: ProviderConnectionPolicy = {
    providerId: 'instagram',
    refresh: 'access_token',
    accessTokenLifetimeMs: 60 * day,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}

function facts(input: Partial<ConnectionHealthFacts> = {}): ConnectionHealthFacts {
    return {
        providerId: 'x',
        connectionState: 'active',
        hasRefreshToken: true,
        connectedAt: now,
        tokenExpiresAt: now + hour,
        refreshTokenIssuedAt: null,
        refreshTokenLifetimeMs: null,
        lastSuccessAt: null,
        lastFailure: null,
        quota: null,
        ...input,
    }
}

describe('connection health', () => {
    test('a fixed refresh-token lifetime is a real deadline a week before it lapses', () => {
        const connected = now - 360 * day
        const health = describeConnectionHealth(
            facts({ providerId: 'linkedin', connectedAt: connected, tokenExpiresAt: now + day }),
            linkedin,
            now
        )
        expect(health?.reconnectAt).toBe(connected + 365 * day)
        expect(health?.state).toBe('expires_soon')
        expect(health?.refreshTokenExpiresAt).toBe(connected + 365 * day)

        const further = describeConnectionHealth(
            facts({ providerId: 'linkedin', connectedAt: now - 300 * day }),
            linkedin,
            now
        )
        expect(further?.state).toBe('healthy')
    })

    test('a rotating refresh token has no deadline, so nothing warns about one', () => {
        const health = describeConnectionHealth(
            facts({ providerId: 'x', tokenExpiresAt: now + 30 * minute }),
            x,
            now
        )
        expect(health?.reconnectAt).toBeNull()
        expect(health?.refreshTokenExpiresAt).toBeNull()
        expect(health?.state).toBe('healthy')
    })

    test('a long-lived Meta token renews itself and is never a reconnect deadline', () => {
        const health = describeConnectionHealth(
            facts({
                providerId: 'instagram',
                hasRefreshToken: false,
                tokenExpiresAt: now + 30 * day,
            }),
            instagram,
            now
        )
        expect(health?.reconnectAt).toBeNull()
        expect(health?.state).toBe('healthy')
    })

    test('a credential the platform rejected needs a reconnect whatever else is true', () => {
        const health = describeConnectionHealth(
            facts({
                lastFailure: { at: now - minute, reason: 'unauthorized', detail: 'invalid_grant' },
            }),
            x,
            now
        )
        expect(health?.state).toBe('reconnect_required')
        expect(connectionAttentionReason(health!)).toBe('reconnect_required')
    })

    test('a failure after the last success is failing; an older one is history', () => {
        const failing = describeConnectionHealth(
            facts({
                lastSuccessAt: now - 3 * hour,
                lastFailure: { at: now - hour, reason: 'quota', detail: null },
            }),
            x,
            now
        )
        expect(failing?.state).toBe('failing')
        expect(connectionAttentionReason(failing!)).toBe('failing:quota')

        const recovered = describeConnectionHealth(
            facts({
                lastSuccessAt: now - minute,
                lastFailure: { at: now - hour, reason: 'quota', detail: null },
            }),
            x,
            now
        )
        expect(recovered?.state).toBe('healthy')
        expect(connectionAttentionReason(recovered!)).toBeNull()
    })

    test('a static app token reports its own expiry and cannot be renewed', () => {
        const wordpress = staticConnectionPolicy('wordpress')
        const health = describeConnectionHealth(
            facts({
                providerId: 'wordpress',
                hasRefreshToken: false,
                tokenExpiresAt: now + 2 * day,
            }),
            wordpress,
            now
        )
        expect(health?.state).toBe('expires_soon')
        expect(health?.reconnectAt).toBe(now + 2 * day)
    })

    test('a credential with no observations and no expiry reads healthy', () => {
        const health = describeConnectionHealth(
            facts({ providerId: 'wordpress', hasRefreshToken: false, tokenExpiresAt: null }),
            staticConnectionPolicy('wordpress'),
            now
        )
        expect(health?.state).toBe('healthy')
    })

    test('refreshing is due two thirds into a two-hour token, not before', () => {
        const due = connectionMaintenanceDue({
            facts: facts({ tokenExpiresAt: now + 30 * minute }),
            policy: x,
            now,
            lastUsedAt: null,
            retryAfter: null,
        })
        expect(due).toEqual({ kind: 'refresh', because: 'expiring' })

        const notYet = connectionMaintenanceDue({
            facts: facts({ tokenExpiresAt: now + 90 * minute }),
            policy: x,
            now,
            lastUsedAt: now,
            retryAfter: null,
        })
        expect(notYet).toBeNull()
    })

    test('a provider with an inactivity rule refreshes before the grant goes quiet', () => {
        const youtube: ProviderConnectionPolicy = {
            providerId: 'youtube',
            refresh: 'refresh_token',
            accessTokenLifetimeMs: hour,
            refreshTokenLifetimeMs: null,
            refreshTokenRotates: false,
            refreshExtendsGrant: true,
            maximumIdleMs: 30 * day,
            keepAlive: null,
        }
        const idle = connectionMaintenanceDue({
            facts: facts({ providerId: 'youtube', tokenExpiresAt: now + hour }),
            policy: youtube,
            now,
            lastUsedAt: now - 11 * day,
            retryAfter: null,
        })
        expect(idle).toEqual({ kind: 'refresh', because: 'idle' })

        const recentlyUsed = connectionMaintenanceDue({
            facts: facts({ providerId: 'youtube', tokenExpiresAt: now + hour }),
            policy: youtube,
            now,
            lastUsedAt: now - day,
            retryAfter: null,
        })
        expect(recentlyUsed).toBeNull()
    })

    test('a rejection a later success disproves is history, and maintenance may run again', () => {
        const recovered = describeConnectionHealth(
            facts({
                lastSuccessAt: now,
                lastFailure: { at: now - hour, reason: 'unauthorized', detail: null },
            }),
            x,
            now
        )
        expect(recovered?.state).toBe('healthy')

        // The rejected grant is not due: its retry clock is null by design, so without this
        // gate the background job would present the dead grant on every tick.
        const rejected = connectionMaintenanceDue({
            facts: facts({
                tokenExpiresAt: now + minute,
                lastFailure: { at: now - hour, reason: 'unauthorized', detail: null },
            }),
            policy: x,
            now,
            lastUsedAt: null,
            retryAfter: null,
        })
        expect(rejected).toBeNull()

        const provenAgain = connectionMaintenanceDue({
            facts: facts({
                tokenExpiresAt: now + minute,
                lastSuccessAt: now,
                lastFailure: { at: now - hour, reason: 'unauthorized', detail: null },
            }),
            policy: x,
            now,
            lastUsedAt: null,
            retryAfter: null,
        })
        expect(provenAgain).toEqual({ kind: 'refresh', because: 'expiring' })
    })

    test('backoff follows the failure: a rejected grant is never retried automatically', () => {
        expect(connectionRetryDelayMs('unauthorized', null)).toBeNull()
        expect(connectionRetryDelayMs('quota', 90 * minute)).toBe(90 * minute)
        expect(connectionRetryDelayMs('quota', null)).toBe(6 * hour)
        expect(connectionRetryDelayMs('unavailable', null)).toBe(hour)
        // A provider that says how long to wait is believed, never less than a minute.
        expect(connectionRetryDelayMs('unavailable', 5 * minute)).toBe(5 * minute)
        expect(connectionRetryDelayMs('unavailable', 1000)).toBe(minute)
    })
})
