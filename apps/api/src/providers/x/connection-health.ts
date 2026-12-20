import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * X: a 2-hour access token and a single-use refresh token with no published fixed lifetime. A
 * refresh issues a new pair and invalidates the presented refresh token, so the pair is read and
 * written in one serialized section (see the credential refresh coordination).
 *
 * https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code
 */
export const xConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'x',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 2 * 60 * 60 * 1000,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}
