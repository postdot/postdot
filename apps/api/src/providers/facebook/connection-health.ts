import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * Facebook: the stored credential is the Page access token, which does not expire on its own when
 * it comes from a long-lived user token. There is nothing to refresh and nothing to keep alive;
 * a revoked app or a removed Page shows up as a failed call instead.
 *
 * https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived
 */
export const facebookConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'facebook',
    refresh: 'none',
    accessTokenLifetimeMs: null,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: false,
    refreshExtendsGrant: false,
    maximumIdleMs: null,
    keepAlive: null,
}
