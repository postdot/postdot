import { InstagramOAuthError } from '@postdot/instagram'

import {
    markReconnectRequired,
    providerGrantReconnectDetail,
    providerGrantUnavailableDetail,
    type ProviderAccessTokenRenewal,
} from '../access-token-renewal'
import { parseInstagramProviderSession } from './session'

const reconnectDetail = providerGrantReconnectDetail

/**
 * The long-lived token refreshes itself. The guards mirror the Instagram publication
 * worker exactly, because the job must never spend the one renewal a token gets wider
 * than the worker would: unknown issuance, Unified tokens and tokens under a day old
 * are left to publish (unsupported here), while a token with no known expiry or a past
 * one can only be reconnected.
 */
export const instagramAccessTokenRenewal: ProviderAccessTokenRenewal = {
    async renewAccessTokenGrant({ publisher, context }) {
        const session = parseInstagramProviderSession(context.secrets.providerSession)
        if (session === null) return { outcome: 'unsupported' }
        const expiresAt = context.credential.expiresAt
        const now = context.now()
        if (expiresAt === null) {
            if (
                session.nonExpiring === true &&
                session.graphOrigin === 'https://graph.facebook.com' &&
                session.issuedAt <= now
            )
                return { outcome: 'unsupported' }
            return { outcome: 'reconnect_required', detail: reconnectDetail }
        }
        if (expiresAt <= now) return { outcome: 'reconnect_required', detail: reconnectDetail }
        // Unified tokens are not renewed by the direct Instagram refresh API.
        if (session.graphOrigin === 'https://graph.facebook.com') return { outcome: 'unsupported' }
        if (now - session.issuedAt < 24 * 60 * 60 * 1000) return { outcome: 'unsupported' }

        const resolved = await publisher
            .resolveInstagramApplication(context.credential.providerApplicationId ?? null)
            .catch(() => undefined)
        if (resolved === undefined) return { outcome: 'unsupported' }
        let refreshed
        try {
            refreshed = await resolved.oauth.refresh({
                accessToken: context.secrets.accessToken,
                issuedAt: session.issuedAt,
                expiresAt,
            })
        } catch (error) {
            const code = error instanceof InstagramOAuthError ? error.code : null
            if (code === 'token_invalid' || code === 'token_expired') {
                const credentialRevision = await markReconnectRequired(context)
                return {
                    credentialRevision,
                    outcome: 'reconnect_required',
                    detail: reconnectDetail,
                }
            }
            if (code === 'token_too_new') return { outcome: 'unsupported' }
            return { outcome: 'failed', detail: providerGrantUnavailableDetail }
        }
        const replaced = await context.replaceTokens({
            accessToken: refreshed.accessToken,
            // The provider grants no refresh token; none is invented.
            refreshToken: null,
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: refreshed.issuedAt,
                appScopedId: session.appScopedId,
                accountType: session.accountType,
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
