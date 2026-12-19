import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * Threads: the same shape as Instagram, with `grant_type=th_refresh_token`. A 60-day long-lived
 * token refreshed with itself, allowed once the token is 24 hours old and before it expires.
 *
 * https://developers.facebook.com/documentation/threads/get-started/long-lived-tokens
 */
export const threadsConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'threads',
    refresh: 'access_token',
    accessTokenLifetimeMs: 60 * 24 * 60 * 60 * 1000,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}
