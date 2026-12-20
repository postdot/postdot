import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * Reddit: a 1-hour access token and a refresh token that does not expire on its own. A channel
 * stays connected until the person revokes the app.
 *
 * https://github.com/reddit-archive/reddit/wiki/oauth2
 */
export const redditConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'reddit',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 60 * 60 * 1000,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: false,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}
