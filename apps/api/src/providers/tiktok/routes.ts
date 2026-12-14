import { createNetworkControlledFetcher } from '@postdot/custom-http'
import {
    TIKTOK_PROVIDER,
    createTikTokPublisher,
    serializeTikTokClientCredentials,
    tiktokPublishingScopes,
    type TikTokClientCredentials,
} from '@postdot/tiktok'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import type { ProviderConnectionRouteOptions } from '../routes'
import { tiktokConnectionBody, tiktokConnectionResponse } from './models'

export function registerTikTokPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: ProviderConnectionRouteOptions & { readonly logger?: Logger }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/tiktok/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: tiktokConnectionBody,
            response: {
                200: tiktokConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createTikTokPublisherConnection',
                summary: 'Create a TikTok publisher connection',
                tags: ['Channels'],
            },
        },
        async ({ authMethod, body, params, status, user }) => {
            if (
                !(await canAccessProjectRole({
                    access: options.access,
                    authMethod,
                    minimumRole: 'editor',
                    projectId: params.projectId,
                    userId: user.id,
                }))
            ) {
                return status(403, forbiddenProjectMutation())
            }

            if (
                !(await publisherStore.hasChannelAccess(
                    params.projectId,
                    params.channelId,
                    user.id
                ))
            ) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const channel = (await options.channels.listChannels(params.projectId, user.id))?.find(
                entry => entry.id === params.channelId && entry.state === 'active'
            )
            if (!channel) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }
            if (
                channel.execution.kind !== 'built_in' ||
                channel.execution.contractId !== 'tiktok'
            ) {
                return status(409, {
                    error: {
                        code: 'incompatible_profile',
                        message: 'This channel does not use the TikTok profile',
                    },
                })
            }

            const existingConnection = await publisherStore.getPublisherConnection(
                params.projectId,
                params.channelId,
                user.id
            )
            if (existingConnection?.state === 'active') {
                return status(409, {
                    error: {
                        code: 'publisher_exists',
                        message: 'This channel already has a publisher',
                    },
                })
            }
            const replaceNonActiveConnection =
                existingConnection === null
                    ? undefined
                    : { id: existingConnection.id, state: existingConnection.state }

            const accessToken = body.accessToken.trim()
            if (accessToken.length === 0 || /\s/.test(accessToken)) {
                return status(400, {
                    error: {
                        code: 'invalid_access_token',
                        message: 'The TikTok access token is invalid',
                    },
                })
            }
            const refreshToken = body.refreshToken?.trim() || undefined
            if (refreshToken !== undefined && /\s/.test(refreshToken)) {
                return status(400, {
                    error: {
                        code: 'invalid_refresh_token',
                        message: 'The TikTok refresh token is invalid',
                    },
                })
            }
            const clientKey = body.clientKey?.trim() || undefined
            const clientSecret = body.clientSecret?.trim() || undefined
            if ((clientKey === undefined) !== (clientSecret === undefined)) {
                return status(400, {
                    error: {
                        code: 'invalid_client_credentials',
                        message: 'Enter both the TikTok client key and client secret, or neither',
                    },
                })
            }
            const clientCredentials: TikTokClientCredentials | undefined =
                clientKey && clientSecret ? { clientKey, clientSecret } : undefined

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const tiktok = createTikTokPublisher({
                fetcher: options.tiktokFetcher ?? createNetworkControlledFetcher(),
            })
            const verified = await tiktok.verifyConnection({ accessToken })
            if (!verified.ok) {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'connection_verification',
                        outcome: verified.outcome.type,
                        code: verified.outcome.code,
                    },
                    'TikTok publisher connection verification failed'
                )
                if (verified.outcome.code === 'unauthorized') {
                    return status(400, {
                        error: {
                            code: 'invalid_access_token',
                            message: 'The TikTok access token could not be verified',
                        },
                    })
                }
                if (verified.outcome.code === 'forbidden') {
                    return status(403, {
                        error: {
                            code: 'insufficient_permissions',
                            message: 'The TikTok account does not grant publishing access',
                        },
                    })
                }
                if (verified.outcome.code === 'rate_limited') {
                    return status(503, {
                        error: {
                            code: 'provider_unavailable',
                            message: 'TikTok temporarily limited the verification request',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'TikTok could not verify the connection',
                    },
                })
            }

            const profile = verified.value.profile
            const accountName = profile.displayName ?? profile.username ?? profile.openId
            const expiresAt =
                body.expiresInSeconds === undefined
                    ? null
                    : publisher.now() + body.expiresInSeconds * 1000
            const providerSession = clientCredentials
                ? serializeTikTokClientCredentials(clientCredentials)
                : undefined

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: TIKTOK_PROVIDER,
                externalAccountId: profile.openId,
                externalAccountName: accountName,
                scopes: [...tiktokPublishingScopes],
                accessToken,
                refreshToken: refreshToken ?? null,
                ...(providerSession === undefined ? {} : { providerSession }),
                expiresAt,
            })
            let credentialId: string
            let savedExternalAccountId = profile.openId
            const shouldRevokeCredentialOnFailure = savedCredential.kind === 'created'
            if (savedCredential.kind === 'created') {
                credentialId = savedCredential.credential.id
                savedExternalAccountId = savedCredential.credential.externalAccountId
            } else if (savedCredential.kind === 'already_exists') {
                savedExternalAccountId = savedCredential.credential.externalAccountId
                const replaced = await credentialStore.replacePublisherCredentialTokens({
                    projectId: params.projectId,
                    credentialId: savedCredential.credential.id,
                    accessToken,
                    refreshToken: refreshToken ?? null,
                    ...(providerSession === undefined ? {} : { providerSession }),
                    expiresAt,
                })
                if (replaced.kind !== 'updated') {
                    return status(409, {
                        error: {
                            code: 'credential_exists',
                            message: 'The TikTok credential could not be updated',
                        },
                    })
                }
                credentialId = replaced.credential.id
            } else {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            if (savedExternalAccountId !== profile.openId) {
                if (shouldRevokeCredentialOnFailure) {
                    await credentialStore.revokePublisherCredential(params.projectId, credentialId)
                }
                return status(409, {
                    error: {
                        code: 'account_mismatch',
                        message: 'This TikTok account differs from the connected account',
                    },
                })
            }

            const connection = await publisherStore.createPublisherConnection({
                projectId: params.projectId,
                channelId: params.channelId,
                subjectId: user.id,
                kind: TIKTOK_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                destination: {
                    type: 'account',
                    id: profile.openId,
                    name: accountName,
                },
            })
            if (connection.kind !== 'created') {
                if (shouldRevokeCredentialOnFailure) {
                    await credentialStore.revokePublisherCredential(params.projectId, credentialId)
                }
                return connection.kind === 'publisher_exists'
                    ? status(409, {
                          error: {
                              code: 'publisher_exists',
                              message: 'This channel already has a publisher',
                          },
                      })
                    : status(400, {
                          error: {
                              code: 'invalid_connection',
                              message: 'The TikTok connection could not be created',
                          },
                      })
            }

            options.onWorkScheduled?.()
            return { connection: connection.connection }
        }
    )
}
