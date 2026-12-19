import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * Instagram: one long-lived token valid 60 days, refreshed with the token itself through
 * `GET /refresh_access_token?grant_type=ig_refresh_token`. Every refresh restarts the 60 days, so
 * the connection slides indefinitely, but a token left unrefreshed for 60 days is dead for good.
 * Refreshing is the documented keep-alive here, which is why the policy declares no separate call.
 *
 * https://developers.facebook.com/docs/instagram-platform/reference/refresh_access_token/
 */
export const instagramConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'instagram',
    refresh: 'access_token',
    accessTokenLifetimeMs: 60 * 24 * 60 * 60 * 1000,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}
