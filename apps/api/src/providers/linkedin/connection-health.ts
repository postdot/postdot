import type { ProviderConnectionPolicy } from '@postdot/core'

/**
 * LinkedIn: a 60-day access token and, in the programmatic refresh program, a 365-day refresh
 * token counted from the original authorization. Refreshing returns a new access token but not a
 * new refresh token, and LinkedIn documents that the refresh token's own lifetime is not reset by
 * use, so the 365-day deadline is real: no background call can move it, and the product warns
 * before it lapses instead.
 *
 * https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens
 */
export const linkedInConnectionHealthPolicy: ProviderConnectionPolicy = {
    providerId: 'linkedin',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 60 * 24 * 60 * 60 * 1000,
    refreshTokenLifetimeMs: 365 * 24 * 60 * 60 * 1000,
    refreshTokenRotates: false,
    refreshExtendsGrant: false,
    maximumIdleMs: null,
    keepAlive: null,
}
