import type { AuthorizationAttempt } from '@postdot/db'
import { digestAuthorizationState } from '@postdot/oauth'
import {
    exchangeYouTubeAuthorization,
    startYouTubeAuthorization,
    youtubePublishingScopes,
} from '@postdot/youtube'

import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { ProviderConnectionRouteOptions } from '../routes'

type Binding = {
    projectId: string
    channelId: string
    subjectId: string
    authMethod: 'session' | 'user_api_key'
}

interface YouTubeCallback {
    attempt: AuthorizationAttempt
    binding: Binding
    actorId: string
    state: string
    stateDigest: Uint8Array
}

export class YouTubeConnectionError extends Error {
    constructor(
        readonly code: string,
        readonly status: 400 | 403 | 404 | 409 | 503
    ) {
        super('The YouTube channel connection could not be completed')
        this.name = 'YouTubeConnectionError'
    }
}

export function createYouTubeConnectionFlow(
    publisher: PublisherRuntime,
    options: Pick<ProviderConnectionRouteOptions, 'channels' | 'access' | 'canManageChannel'>
) {
    const { publisherStore, authorizationAttemptStore, credentialStore } = publisher

    async function authorize(binding: Binding) {
        const { projectId, channelId, subjectId } = binding
        if (binding.authMethod !== 'session') throw new YouTubeConnectionError('forbidden', 403)
        if (!(await publisherStore.hasChannelAccess(projectId, channelId, subjectId))) {
            throw new YouTubeConnectionError('not_found', 404)
        }
        if (
            !(await options.access.canAccessProject(projectId, subjectId, 'editor')) ||
            !(await options.canManageChannel(projectId, channelId, subjectId))
        ) {
            throw new YouTubeConnectionError('forbidden', 403)
        }
        const channel = (await options.channels.listChannels(projectId, subjectId))?.find(
            entry => entry.id === channelId && entry.state === 'active'
        )
        if (!channel) throw new YouTubeConnectionError('not_found', 404)
        if (channel.execution.kind !== 'built_in' || channel.execution.contractId !== 'youtube') {
            throw new YouTubeConnectionError('incompatible_profile', 409)
        }
        const actorId = await publisherStore.getProjectActorId(projectId, subjectId)
        if (!actorId) throw new YouTubeConnectionError('not_found', 404)
        return actorId
    }

    return {
        async start(binding: Binding, returnPath: string, applicationId?: string) {
            const actorId = await authorize(binding)
            const application = await publisher.resolveYouTubeApplication(applicationId)
            if (!application) throw new YouTubeConnectionError('provider_unavailable', 503)
            const connection = await publisherStore.getPublisherConnection(
                binding.projectId,
                binding.channelId,
                binding.subjectId
            )
            if (connection?.state === 'active') throw new YouTubeConnectionError('conflict', 409)
            const request = await startYouTubeAuthorization(application)
            const result = await authorizationAttemptStore.createAuthorizationAttempt({
                projectId: binding.projectId,
                channelId: binding.channelId,
                connectedByActorId: actorId,
                providerId: 'youtube',
                providerApplicationId: application.applicationId,
                callbackUri: application.callbackUri,
                scopes: youtubePublishingScopes,
                returnPath,
                stateDigest: await digestAuthorizationState(request.state),
                codeVerifier: request.codeVerifier,
                context: {
                    clientId: application.clientId,
                    connectionId: connection?.id ?? null,
                    channelId: connection?.externalAccountId ?? null,
                },
            })
            if (result.kind !== 'created') throw new YouTubeConnectionError('conflict', 409)
            return { url: request.url.toString() }
        },

        async lookup(subjectId: string, parameters: URLSearchParams): Promise<YouTubeCallback> {
            const state = parameters.get('state')
            if (
                parameters.getAll('state').length !== 1 ||
                !state ||
                !/^[\x21-\x7e]{32,512}$/.test(state)
            ) {
                throw new YouTubeConnectionError('invalid_callback', 400)
            }
            const stateDigest = await digestAuthorizationState(state)
            const attempt = await authorizationAttemptStore.getAuthorizationAttempt(stateDigest)
            if (
                !attempt ||
                attempt.providerId !== 'youtube' ||
                attempt.callbackUri !== publisher.youtubeCallbackUri
            ) {
                throw new YouTubeConnectionError('invalid_callback', 400)
            }
            const binding = {
                projectId: attempt.projectId,
                channelId: attempt.channelId,
                subjectId,
                authMethod: 'session',
            } as const
            const actorId = await authorize(binding)
            if (actorId !== attempt.connectedByActorId)
                throw new YouTubeConnectionError('invalid_callback', 400)
            return { attempt, actorId, binding, state, stateDigest }
        },

        async complete(callback: YouTubeCallback, parameters: URLSearchParams) {
            const { attempt, actorId, binding, state, stateDigest } = callback
            const { projectId, channelId, subjectId } = binding
            const application = await publisher.resolveYouTubeApplication(
                attempt.providerApplicationId ?? null
            )
            if (!application || application.clientId !== attempt.context.clientId) {
                throw new YouTubeConnectionError('provider_unavailable', 503)
            }
            const consumed = await authorizationAttemptStore.consumeAuthorizationAttempt({
                stateDigest,
                connectedByActorId: actorId,
                providerId: 'youtube',
                callbackUri: application.callbackUri,
            })
            if (consumed.kind !== 'consumed' || !consumed.codeVerifier) {
                throw new YouTubeConnectionError('invalid_callback', 400)
            }
            const result = await exchangeYouTubeAuthorization({
                ...application,
                callbackParameters: parameters,
                codeVerifier: consumed.codeVerifier,
                expectedState: state,
            })
            if (result.kind !== 'connected') {
                const code =
                    result.kind === 'access-denied'
                        ? 'authorization_denied'
                        : result.kind.replaceAll('-', '_')
                throw new YouTubeConnectionError(code, 400)
            }
            const { channel, tokens } = result
            const expiresAt = publisher.now() + (tokens.expiresInSeconds ?? 0) * 1000
            if (!Number.isSafeInteger(expiresAt) || !tokens.refreshToken) {
                throw new YouTubeConnectionError('provider_unavailable', 503)
            }

            return publisher.persistYouTubeConnection(async () => {
                if ((await authorize(binding)) !== actorId)
                    throw new YouTubeConnectionError('forbidden', 403)
                const current = await publisher.resolveYouTubeApplication(application.applicationId)
                if (
                    current?.clientId !== application.clientId ||
                    current.clientSecret !== application.clientSecret
                ) {
                    throw new YouTubeConnectionError('provider_unavailable', 503)
                }
                const connection = await publisherStore.getPublisherConnection(
                    projectId,
                    channelId,
                    subjectId
                )
                if (
                    connection?.state === 'active' ||
                    (connection?.id ?? null) !== attempt.context.connectionId
                ) {
                    throw new YouTubeConnectionError('conflict', 409)
                }
                if (
                    connection &&
                    (connection.externalAccountId !== channel.id ||
                        attempt.context.channelId !== channel.id)
                ) {
                    throw new YouTubeConnectionError('channel_mismatch', 409)
                }
                const credentials = {
                    projectId,
                    providerApplicationId: application.applicationId,
                    scopes: tokens.scopes ?? youtubePublishingScopes,
                    accessToken: tokens.accessToken,
                    refreshToken: tokens.refreshToken,
                    expiresAt,
                }
                const saved = await credentialStore.createPublisherCredential({
                    ...credentials,
                    providerId: 'youtube',
                    connectedByActorId: actorId,
                    externalAccountId: channel.id,
                    externalAccountName: channel.title,
                })
                if (saved.kind === 'not_found') throw new YouTubeConnectionError('not_found', 404)
                if (saved.kind === 'already_exists') {
                    if (saved.credential.providerApplicationId !== application.applicationId) {
                        throw new YouTubeConnectionError('conflict', 409)
                    }
                    const refreshed = await credentialStore.replacePublisherCredentialTokens({
                        ...credentials,
                        credentialId: saved.credential.id,
                    })
                    if (refreshed.kind !== 'updated')
                        throw new YouTubeConnectionError('conflict', 409)
                }
                const connected = await publisherStore.createPublisherConnection({
                    projectId,
                    channelId,
                    subjectId,
                    kind: 'youtube',
                    credentialId: saved.credential.id,
                    ...(connection
                        ? {
                              replaceNonActiveConnection: {
                                  id: connection.id,
                                  state: connection.state,
                              },
                          }
                        : {}),
                })
                if (connected.kind !== 'created') throw new YouTubeConnectionError('conflict', 409)
                return attempt.returnPath
            })
        },
    }
}
