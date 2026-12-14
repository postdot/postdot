import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    LEMMY_PROVIDER,
    createLemmyPublisher,
    isLemmyAccessToken,
    isLemmyCommunityName,
    normalizeLemmyAccessToken,
    normalizeLemmyCommunityName,
    normalizeLemmySiteUrl,
    type LemmyFetcher,
} from '@postdot/lemmy'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { lemmyConnectionBody, lemmyConnectionResponse } from './models'

export function registerLemmyPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly lemmyFetcher?: LemmyFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/lemmy/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: lemmyConnectionBody,
            response: {
                200: lemmyConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createLemmyPublisherConnection',
                summary: 'Create a Lemmy publisher connection',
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

            let siteUrl: string
            try {
                siteUrl = normalizeLemmySiteUrl(body.instanceUrl)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_site_url',
                        message: 'The Lemmy installation URL is invalid',
                    },
                })
            }

            if (!isLemmyAccessToken(body.accessToken)) {
                return status(400, {
                    error: {
                        code: 'invalid_access_token',
                        message: 'The Lemmy access token is invalid',
                    },
                })
            }
            const accessToken = normalizeLemmyAccessToken(body.accessToken)

            if (!isLemmyCommunityName(body.communityName)) {
                return status(400, {
                    error: {
                        code: 'invalid_community',
                        message: 'The Lemmy community name is invalid',
                    },
                })
            }
            const communityName = normalizeLemmyCommunityName(body.communityName)

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const lemmy = createLemmyPublisher({
                fetcher: options.lemmyFetcher ?? createNetworkControlledFetcher(),
            })
            const verified = await lemmy.verifyConnection({
                siteUrl,
                accessToken,
                communityName,
            })
            if (verified.kind === 'failure') {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'connection_verification',
                        outcome: verified.outcome.type,
                        code: verified.outcome.code,
                    },
                    'Lemmy publisher connection verification failed'
                )
                if (
                    verified.outcome.type === 'permanent_failure' &&
                    verified.outcome.code === 'forbidden'
                ) {
                    return status(403, {
                        error: {
                            code: 'insufficient_permissions',
                            message: verified.outcome.errorMessage,
                        },
                    })
                }
                if (
                    verified.outcome.type === 'permanent_failure' &&
                    (verified.outcome.code === 'not_found' ||
                        verified.outcome.code === 'invalid_request')
                ) {
                    return status(400, {
                        error: {
                            code: 'invalid_community',
                            message: verified.outcome.errorMessage,
                        },
                    })
                }
                if (
                    verified.outcome.type === 'permanent_failure' &&
                    (verified.outcome.code === 'authentication_required' ||
                        verified.outcome.code === 'invalid_input')
                ) {
                    return status(400, {
                        error: {
                            code: 'invalid_access_token',
                            message: 'The Lemmy access token could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'Lemmy could not verify the connection',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: LEMMY_PROVIDER,
                externalAccountId: verified.value.accountId,
                externalAccountName: verified.value.username,
                scopes: [],
                accessToken,
                expiresAt: null,
            })
            let credentialId: string
            const shouldRevokeCredentialOnFailure = savedCredential.kind === 'created'
            if (savedCredential.kind === 'created') {
                credentialId = savedCredential.credential.id
            } else if (savedCredential.kind === 'already_exists') {
                const replaced = await credentialStore.replacePublisherCredentialTokens({
                    projectId: params.projectId,
                    credentialId: savedCredential.credential.id,
                    accessToken,
                    refreshToken: null,
                    expiresAt: null,
                })
                if (replaced.kind !== 'updated') {
                    return status(409, {
                        error: {
                            code: 'credential_exists',
                            message: 'The Lemmy credential could not be updated',
                        },
                    })
                }
                credentialId = replaced.credential.id
            } else {
                return status(404, {
                    error: {
                        code: 'not_found',
                        message: 'Project not found',
                    },
                })
            }

            const connection = await publisherStore.createPublisherConnection({
                projectId: params.projectId,
                channelId: params.channelId,
                subjectId: user.id,
                kind: LEMMY_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: verified.value.siteUrl,
                // The community lives on this connection destination (like a
                // Matrix room ID or a Discourse category), never in the
                // shared per-account credential, so channels sharing one
                // account can target different communities and installations.
                destination: {
                    type: 'channel' as const,
                    id: String(verified.value.communityId),
                    name: verified.value.communityName,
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
                              message: 'The Lemmy connection could not be created',
                          },
                      })
            }

            options.onWorkScheduled?.()
            return { connection: connection.connection }
        }
    )
}
