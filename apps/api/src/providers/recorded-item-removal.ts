import type { RemoteRemovalOutcome } from '@postdot/core'

import { effectFetcher } from '../modules/workflow/providers/effect-fetcher'
import type {
    ProviderRemoval,
    ProviderRemovalTarget,
    RemovalExecutionContext,
    RemovalTargetItem,
} from './removal-contract'

const inactive = {
    type: 'permanent_failure',
    code: 'invalid_request',
    errorMessage: 'The removal claim is no longer active',
} as const

export function createRecordedItemRemoval<Item>(options: {
    readonly id: string
    readonly parseItem: (target: ProviderRemovalTarget, externalId: string) => Item | null
    readonly checkEligibility?: ProviderRemoval['checkEligibility']
    readonly prepareToken?: (
        target: ProviderRemovalTarget,
        context: RemovalExecutionContext
    ) => Promise<string | null>
    readonly removeItem: (
        item: Item,
        input: {
            readonly accessToken: string
            readonly fetcher: ReturnType<typeof effectFetcher>
            readonly signal: AbortSignal
        }
    ) => Promise<RemoteRemovalOutcome>
}): ProviderRemoval {
    function removalItems(target: ProviderRemovalTarget) {
        const items: { receipt: RemovalTargetItem; item: Item }[] = []
        for (const receipt of target.items) {
            const item = options.parseItem(target, receipt.externalId)
            if (item === null) return null
            items.push({ receipt, item })
        }
        return items.length > 0 ? items.reverse() : null
    }

    return {
        id: options.id,
        supportsRemoteRemoval: true,

        async removePublication(target, context) {
            const eligibilityFailure = options.checkEligibility?.(target, context.now)
            if (eligibilityFailure) return { type: 'permanent_failure', ...eligibilityFailure }

            const items = removalItems(target)
            if (!items) {
                return {
                    type: 'permanent_failure',
                    code: 'invalid_request',
                    errorMessage: 'The recorded platform post identifier or destination is invalid',
                }
            }

            const credentialStore = context.publisher.credentialStore
            const accessToken = options.prepareToken
                ? await options.prepareToken(target, context)
                : (
                      await credentialStore.resolvePublisherCredentialSecrets(
                          target.projectId,
                          target.credentialId
                      )
                  )?.accessToken
            if (context.signal.aborted) {
                return {
                    type: 'ambiguous',
                    code: 'provider_timeout',
                    errorMessage: 'The platform removal request timed out before completion',
                }
            }
            if (!accessToken) {
                if (!(await context.stillEligible())) return inactive
                return {
                    type: 'permanent_failure',
                    code: 'reconnect_required',
                    errorMessage: 'Reconnect this channel before removing this post',
                }
            }
            if (!(await context.onEffectStart())) return inactive

            // The request URL can contain a credential. Use an untraced default fetcher.
            const fetcher = effectFetcher(context.signal, context.fetcher ?? fetch, async () => {
                if (!(await context.stillEligible())) throw new Error(inactive.errorMessage)
            })
            let allAlreadyGone = true
            for (const { receipt, item } of items) {
                const outcome = await options.removeItem(item, {
                    accessToken,
                    fetcher,
                    signal: context.signal,
                })
                if (outcome.type !== 'removed') {
                    if (
                        outcome.type === 'permanent_failure' &&
                        outcome.code === 'authentication_required'
                    ) {
                        await credentialStore.markPublisherCredentialReconnectRequired(
                            target.projectId,
                            target.credentialId
                        )
                    }
                    return outcome
                }
                allAlreadyGone &&= outcome.alreadyGone === true
                await context.onItemRemoved?.(receipt)
            }
            return allAlreadyGone ? { type: 'removed', alreadyGone: true } : { type: 'removed' }
        },
    }
}
