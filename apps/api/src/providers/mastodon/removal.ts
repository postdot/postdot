import type { RemoteRemovalOutcome } from '@postdot/core'
import {
    deleteMastodonStatus,
    normalizeMastodonInstanceOrigin,
    type MastodonFetcher,
} from '@postdot/mastodon'

import type { ProviderRemoval } from '../removal-contract'
import { prepareMastodonReplyAccount } from './reply'

function resolveOrigin(endpointUrl: string | null, externalUrl: string | null): string | null {
    for (const candidate of [endpointUrl, externalUrl]) {
        if (!candidate) continue
        try {
            return normalizeMastodonInstanceOrigin(new URL(candidate).origin)
        } catch {
            // Try the next candidate.
        }
    }
    return null
}

export const mastodonRemoval: ProviderRemoval = {
    id: 'mastodon',
    supportsRemoteRemoval: true,

    checkEligibility(target) {
        if (!resolveOrigin(target.endpointUrl, target.externalUrl)) {
            return {
                code: 'invalid_request',
                errorMessage: 'The Mastodon server address for this channel is unavailable',
            }
        }
        if (
            target.items.length === 0 ||
            target.items.some(item => !/^\d+$/.test(item.externalId))
        ) {
            return {
                code: 'invalid_request',
                errorMessage: 'The recorded Mastodon status identifier is invalid',
            }
        }
        return null
    },

    async removePublication(target, context): Promise<RemoteRemovalOutcome> {
        const origin = resolveOrigin(target.endpointUrl, target.externalUrl)
        if (!origin) {
            return {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: 'The Mastodon server address for this channel is unavailable',
            }
        }

        const prepared = await prepareMastodonReplyAccount({
            work: {
                projectId: target.projectId,
                credentialId: target.credentialId,
                instanceOrigin: origin,
            },
            publisher: context.publisher,
            signal: context.signal,
            now: context.now,
        })
        if (prepared.kind === 'failed') {
            return {
                type: 'permanent_failure',
                code: 'authentication_required',
                errorMessage:
                    'errorMessage' in prepared.outcome
                        ? prepared.outcome.errorMessage
                        : 'Reconnect the Mastodon channel before removing this post',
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

        const fetcher: MastodonFetcher = context.fetcher ?? prepared.fetcher
        let allAlreadyGone = true

        // Delete replies before root when removing a thread.
        for (const item of [...target.items].reverse()) {
            const outcome = await deleteMastodonStatus({
                baseUrl: prepared.origin,
                accessToken: prepared.accessToken,
                statusId: item.externalId,
                fetcher,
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
