import { createNetworkControlledFetcher } from '@postdot/custom-http'
import {
    ThreadsOAuthError,
    normalizeThreadsAccessToken,
    refreshThreadsAccessToken,
    THREADS_MAX_RESPONSE_BYTES,
} from '@postdot/threads'

import {
    markReconnectRequired,
    providerGrantReconnectDetail,
    providerGrantUnavailableDetail,
    type ProviderAccessTokenRenewal,
} from '../access-token-renewal'
import { parseThreadsProviderSession } from './session'

const reconnectDetail = providerGrantReconnectDetail

/**
 * The long-lived token refreshes itself through the Threads refresh call, allowed once
 * the token is a day old and before it expires; anything else is left to publish or
 * needs a reconnect. The transport defaults to the controlled fetcher capped at the
 * Threads response limit, as the publication worker runs it.
 */
export const threadsAccessTokenRenewal: ProviderAccessTokenRenewal = {
    async renewAccessTokenGrant({ context, fetcher }) {
        const expiresAt = context.credential.expiresAt
        if (expiresAt !== null && expiresAt <= context.now())
            return { outcome: 'reconnect_required', detail: reconnectDetail }
        const session = parseThreadsProviderSession(context.secrets.providerSession)
        if (session === null) return { outcome: 'unsupported' }
        if (context.now() - session.issuedAt < 24 * 60 * 60 * 1000)
            return { outcome: 'unsupported' }
        let accessToken: string
        try {
            accessToken = normalizeThreadsAccessToken(context.secrets.accessToken)
        } catch {
            return { outcome: 'reconnect_required', detail: reconnectDetail }
        }
        let refreshed
        try {
            refreshed = await refreshThreadsAccessToken(
                { accessToken },
                {
                    fetcher:
                        fetcher ??
                        createNetworkControlledFetcher({
                            maxResponseBytes: THREADS_MAX_RESPONSE_BYTES,
                        }),
                    now: context.now,
                }
            )
        } catch (error) {
            const code = error instanceof ThreadsOAuthError ? error.code : null
            if (code === 'unauthorized' || code === 'token_invalid') {
                const credentialRevision = await markReconnectRequired(context)
                return {
                    credentialRevision,
                    outcome: 'reconnect_required',
                    detail: reconnectDetail,
                }
            }
            return { outcome: 'failed', detail: providerGrantUnavailableDetail }
        }
        const replaced = await context.replaceTokens({
            accessToken: refreshed.accessToken,
            refreshToken: null,
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: context.now(),
                userId: session.userId,
            }),
            expiresAt: refreshed.expiresAt,
        })
        if (replaced.kind !== 'updated') return { outcome: 'conflict' }
        return {
            outcome: 'refreshed',
            credentialRevision: replaced.revision,
            accessTokenExpiresInSeconds: refreshed.expiresInSeconds,
            refreshTokenRotated: false,
        }
    },
}
