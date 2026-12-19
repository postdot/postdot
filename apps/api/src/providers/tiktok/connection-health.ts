import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * TikTok reports both lifetimes in its token response: a 24-hour access token and a refresh token
 * with `refresh_expires_in` (365 days). Every refresh returns a new pair, so a channel refreshed
 * inside the window never needs a reconnect. The reported lifetime overrides the number here.
 *
 * https://developers.tiktok.com/doc/oauth-user-access-token-management
 */
export const tikTokConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'tiktok',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 24 * 60 * 60 * 1000,
    refreshTokenLifetimeMs: 365 * 24 * 60 * 60 * 1000,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}
