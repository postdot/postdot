import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * Pinterest: a 30-day access token and a continuous refresh token with a 60-day window. Each
 * refresh issues a new refresh token and a new 60 days, so refreshing keeps a connection alive
 * indefinitely while a 60-day silence ends it.
 *
 * https://developers.pinterest.com/docs/getting-started/set-up-authentication-and-authorization/
 */
export const pinterestConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'pinterest',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 30 * 24 * 60 * 60 * 1000,
    refreshTokenLifetimeMs: 60 * 24 * 60 * 60 * 1000,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}
