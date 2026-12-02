import { Agent } from '@atproto/api'
import {
    BLUESKY_RECONNECT_FOR_DELETE_MESSAGE,
    deleteBlueskyPost,
    hasBlueskyDeleteScope,
    parseBlueskyPostUri,
} from '@postdot/bluesky'
import type { RemoteRemovalOutcome } from '@postdot/core'

import type { ProviderRemoval } from '../removal-contract'
import { restoreCredentialBlueskySession } from './credential-session'

export const blueskyRemoval: ProviderRemoval = {
    id: 'bluesky',
    supportsRemoteRemoval: true,

    checkEligibility(target) {
        if (!hasBlueskyDeleteScope(target.scopes)) {
            return {
                code: 'reconnect_required',
                errorMessage: BLUESKY_RECONNECT_FOR_DELETE_MESSAGE,
            }
        }
        if (target.items.length === 0) {
            return {
                code: 'invalid_request',
                errorMessage: 'The recorded Bluesky post URI is unavailable',
            }
        }
        for (const item of target.items) {
            const parsed = parseBlueskyPostUri(item.externalId)
            if (!parsed || parsed.did !== target.externalAccountId) {
                return {
                    code: 'invalid_request',
                    errorMessage: 'The recorded Bluesky post does not match this connected account',
                }
            }
        }
        return null
    },

    async removePublication(target, context): Promise<RemoteRemovalOutcome> {
        const eligibilityFailure = this.checkEligibility?.(target)
        if (eligibilityFailure) {
            return {
                type: 'permanent_failure',
                code: eligibilityFailure.code,
                errorMessage: eligibilityFailure.errorMessage,
            }
        }

        let restored: Awaited<ReturnType<typeof restoreCredentialBlueskySession>>
        try {
            restored = await restoreCredentialBlueskySession({
                projectId: target.projectId,
                credentialId: target.credentialId,
                accountId: target.externalAccountId,
                credentials: context.publisher.credentialStore,
                resolveOAuth: context.publisher.resolveBlueskyOAuth,
                restoreSession: context.restoreBlueskySession,
                signal: context.signal,
            })
        } catch {
            return {
                type: 'permanent_failure',
                code: 'reconnect_required',
                errorMessage:
                    'The Bluesky session could not be restored. Reconnect the channel to continue.',
            }
        }

        let grantedScopes: string[]
        try {
            const grant = await restored.session.getTokenInfo()
            grantedScopes = grant.scope.split(/\s+/).filter(Boolean)
        } catch {
            // Nothing was sent yet, so a retry is safe.
            return {
                type: 'retryable_failure',
                code: 'provider_unavailable',
                errorMessage: 'Could not confirm the Bluesky session permissions. Try again.',
            }
        }
        if (
            restored.session.did !== target.externalAccountId ||
            !hasBlueskyDeleteScope(grantedScopes)
        ) {
            return {
                type: 'permanent_failure',
                code: 'reconnect_required',
                errorMessage: BLUESKY_RECONNECT_FOR_DELETE_MESSAGE,
            }
        }

        if (context.signal.aborted || !(await context.stillEligible())) {
            return {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: 'The removal claim is no longer active',
            }
        }

        const started = await context.onEffectStart()
        if (!started) {
            return {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: 'The removal claim is no longer active',
            }
        }

        const agent = new Agent(restored.session)
        let allAlreadyGone = true

        for (const item of [...target.items].reverse()) {
            const outcome = await deleteBlueskyPost({
                agent,
                uri: item.externalId,
                signal: context.signal,
            })
            if (outcome.type !== 'removed') {
                if (
                    outcome.type === 'permanent_failure' &&
                    outcome.code === 'authentication_required'
                ) {
                    await context.publisher.credentialStore.markPublisherCredentialReconnectRequired(
                        target.projectId,
                        target.credentialId
                    )
                }
                return outcome
            }
            if (!outcome.alreadyGone) allAlreadyGone = false
            await context.onItemRemoved?.(item)
        }

        return allAlreadyGone ? { type: 'removed', alreadyGone: true } : { type: 'removed' }
    },
}
