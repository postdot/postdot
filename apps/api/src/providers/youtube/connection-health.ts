import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * Google issues a 1-hour access token and a refresh token that has no fixed lifetime, except that
 * one unused for six months is revoked. Using the API does not reset that clock; using the refresh
 * token does. The policy therefore refreshes every ten days whether or not a post is due, which is
 * the documented answer to a channel that expires faster when it is idle.
 *
 * https://developers.google.com/identity/protocols/oauth2 (Refresh token expiration)
 */
export const youTubeConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'youtube',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 60 * 60 * 1000,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: false,
    refreshExtendsGrant: true,
    maximumIdleMs: 30 * 24 * 60 * 60 * 1000,
    keepAlive: null,
}
