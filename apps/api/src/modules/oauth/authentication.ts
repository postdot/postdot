import type { PostdotAuth } from '@postdot/auth'
import { apiKeyClientName } from '@postdot/core'
import type { AccessStore, ApiKeyUsageStore, OAuthStore } from '@postdot/db'

import {
    createUserApiKeyAuthenticator,
    type AuthenticatedUserApiKey,
    type UserApiKeyAuthenticatorOptions,
} from '../access/user-api-key-authentication'
import { permissionsForCapabilities } from '../projects/api-key-permissions'
import { sha256Hex } from './crypto'
import { toCapabilityList } from './scopes'

export const oauthAccessTokenPrefix = 'postdot_oat_'
export const oauthRefreshTokenPrefix = 'postdot_ort_'

export interface OAuthTokenAuthenticatorOptions {
    readonly now?: () => number
}

/**
 * Verifies an OAuth access token as a connected-agent grant. The result has
 * the user API key shape on purpose: the request guard, capability ceiling,
 * project scope and live access intersection then apply identically, and an
 * OAuth token can never reach session-only administration.
 */
export function createOAuthTokenAuthenticator(
    store: OAuthStore,
    options: OAuthTokenAuthenticatorOptions = {}
) {
    const now = options.now ?? Date.now
    return async (
        token: string,
        context: {
            readonly userAgent?: string | null
            readonly recordUsage?: boolean
            /** True only for requests dispatched through the MCP endpoint. */
            readonly viaMcp?: boolean
        } = {}
    ): Promise<AuthenticatedUserApiKey | null> => {
        if (!token.startsWith(oauthAccessTokenPrefix)) return null
        try {
            const resolved = await store.getAccessTokenContext(sha256Hex(token), now())
            if (resolved === null) return null
            const { grant } = resolved
            // RFC 8707: a grant issued for the MCP resource authenticates MCP
            // dispatch only. Whole-API grants carry the issuer origin instead.
            if (grant.resource.endsWith('/mcp') && context.viaMcp !== true) return null
            if (context.recordUsage !== false) {
                try {
                    await store.touchGrantUse(grant.id, apiKeyClientName(context.userAgent), now())
                } catch (error) {
                    console.error('[postdot-oauth] failed to record grant use', error)
                }
            }
            return {
                keyId: grant.id,
                name: grant.clientName,
                projectIds: grant.projectIds,
                ownerUserId: grant.userId,
                displayName: `Connected agent: ${grant.clientName}`,
                actsAs: 'agent',
                permissions: permissionsForCapabilities(toCapabilityList(grant.capabilities)),
            } as AuthenticatedUserApiKey
        } catch {
            return null
        }
    }
}

export interface AgentTokenAuthenticatorOptions extends UserApiKeyAuthenticatorOptions {
    readonly auth: PostdotAuth
    readonly oauth: OAuthStore
    /** When provided, tokens belonging to a disabled installation member are rejected. */
    readonly access?: Pick<AccessStore, 'getInstanceMembership'>
}

/** One authenticator for Bearer tokens: OAuth grants first by prefix, then API keys. */
export function createAgentTokenAuthenticator(options: AgentTokenAuthenticatorOptions) {
    const oauthAuthenticate = createOAuthTokenAuthenticator(options.oauth, { now: options.now })
    const apiKeyAuthenticate = createUserApiKeyAuthenticator(options.auth, options)
    return async (
        token: string,
        context: {
            readonly userAgent?: string | null
            readonly recordUsage?: boolean
            readonly viaMcp?: boolean
        } = {}
    ): Promise<AuthenticatedUserApiKey | null> => {
        const authenticated = token.startsWith(oauthAccessTokenPrefix)
            ? await oauthAuthenticate(token, context)
            : await apiKeyAuthenticate(token, context)
        if (authenticated === null) return null
        if (options.access !== undefined) {
            const membership = await options.access.getInstanceMembership(authenticated.ownerUserId)
            if (membership !== null && membership.state !== 'enabled') return null
        }
        return authenticated
    }
}

export type { ApiKeyUsageStore }
