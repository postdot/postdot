import type { RemoteRemovalOutcome } from '@postdot/core'
import { refreshAccessToken } from '@postdot/oauth'
import { deleteXTweet, type XFetcher } from '@postdot/x'

import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type { ProviderRemoval } from '../removal-contract'

const REFRESH_BUFFER_MS = 60_000

export async function prepareXAccessToken(input: {
    readonly projectId: string
    readonly credentialId: string
    readonly forceRefresh: boolean
    readonly now: number
    readonly signal: AbortSignal
    readonly publisher: Parameters<ProviderRemoval['removePublication']>[1]['publisher']
}): Promise<
    | { readonly kind: 'ready'; readonly accessToken: string }
    | { readonly kind: 'failed'; readonly outcome: RemoteRemovalOutcome }
> {
    return input.publisher.credentialStore.withPublisherCredentialRefresh(
        input.projectId,
        input.credentialId,
        async context => {
            if (!context) {
                return {
                    kind: 'failed',
                    outcome: {
                        type: 'permanent_failure',
                        code: 'reconnect_required',
                        errorMessage: 'Reconnect the X channel before removing this post',
                    },
                } as const
            }

            let accessToken = context.secrets.accessToken
            const expiresAt = context.credential.expiresAt
            const needsRefresh =
                input.forceRefresh ||
                (expiresAt !== null && expiresAt <= context.now() + REFRESH_BUFFER_MS)

            if (needsRefresh) {
                const refreshToken = context.secrets.refreshToken
                const oauth = input.publisher.resolveXOAuth
                    ? await input.publisher.resolveXOAuth(
                          context.credential.providerApplicationId ?? null
                      )
                    : input.publisher.x
                if (!refreshToken || !oauth) {
                    await input.publisher.credentialStore.markPublisherCredentialReconnectRequired(
                        input.projectId,
                        input.credentialId
                    )
                    return {
                        kind: 'failed',
                        outcome: {
                            type: 'permanent_failure',
                            code: 'reconnect_required',
                            errorMessage:
                                'The X session expired. Reconnect the channel to continue.',
                        },
                    } as const
                }

                try {
                    const refreshed = await refreshAccessToken({
                        authorizationServer: oauth.authorizationServer,
                        clientId: oauth.clientId,
                        clientAuthentication: oauth.clientAuthentication,
                        refreshToken,
                        fetcher: effectFetcher(input.signal),
                    })
                    const newExpiresAt =
                        refreshed.expiresInSeconds !== null
                            ? context.now() + refreshed.expiresInSeconds * 1000
                            : null
                    await context.replaceTokens({
                        accessToken: refreshed.accessToken,
                        refreshToken: refreshed.refreshToken ?? refreshToken,
                        expiresAt: newExpiresAt,
                        scopes: refreshed.scopes ?? context.credential.scopes,
                    })
                    accessToken = refreshed.accessToken
                } catch {
                    await input.publisher.credentialStore.markPublisherCredentialReconnectRequired(
                        input.projectId,
                        input.credentialId
                    )
                    return {
                        kind: 'failed',
                        outcome: {
                            type: 'permanent_failure',
                            code: 'reconnect_required',
                            errorMessage:
                                'The X session could not be refreshed. Reconnect the channel to continue.',
                        },
                    } as const
                }
            }

            return { kind: 'ready', accessToken } as const
        },
        input.signal
    )
}

export const xRemoval: ProviderRemoval = {
    id: 'x',
    supportsRemoteRemoval: true,

    checkEligibility(target) {
        if (
            target.items.length === 0 ||
            target.items.some(item => !/^\d+$/.test(item.externalId))
        ) {
            return {
                code: 'invalid_request',
                errorMessage: 'The recorded X post identifier is invalid',
            }
        }
        return null
    },

    async removePublication(target, context): Promise<RemoteRemovalOutcome> {
        let prepared = await prepareXAccessToken({
            projectId: target.projectId,
            credentialId: target.credentialId,
            forceRefresh: false,
            now: context.now,
            signal: context.signal,
            publisher: context.publisher,
        })
        if (prepared.kind === 'failed') return prepared.outcome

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

        const fetcher: XFetcher | undefined = context.fetcher
        let accessToken = prepared.accessToken
        let retriedAuth = false
        let allAlreadyGone = true

        for (const item of [...target.items].reverse()) {
            let outcome = await deleteXTweet({
                accessToken,
                tweetId: item.externalId,
                fetcher,
                signal: context.signal,
            })

            if (
                outcome.type === 'permanent_failure' &&
                outcome.code === 'authentication_required' &&
                !retriedAuth
            ) {
                retriedAuth = true
                prepared = await prepareXAccessToken({
                    projectId: target.projectId,
                    credentialId: target.credentialId,
                    forceRefresh: true,
                    now: context.now,
                    signal: context.signal,
                    publisher: context.publisher,
                })
                if (prepared.kind === 'failed') return prepared.outcome
                accessToken = prepared.accessToken
                outcome = await deleteXTweet({
                    accessToken,
                    tweetId: item.externalId,
                    fetcher,
                    signal: context.signal,
                })
            }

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
