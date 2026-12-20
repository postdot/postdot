import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * AT Protocol: a 2-hour access token and a single-use refresh token whose session lives two weeks.
 * A quiet account loses the session unless it is refreshed, so the policy refreshes weekly rather
 * than waiting for the next post.
 *
 * https://atproto.com/specs/oauth
 */
export const blueskyConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'bluesky',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 2 * 60 * 60 * 1000,
    refreshTokenLifetimeMs: 14 * 24 * 60 * 60 * 1000,
    refreshTokenRotates: true,
    refreshExtendsGrant: false,
    maximumIdleMs: 7 * 24 * 60 * 60 * 1000,
    keepAlive: null,
}
