import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    DISCOURSE_PROVIDER,
    createDiscoursePublisher,
    isDiscourseApiKey,
    isDiscourseApiUsername,
    isDiscourseCategoryId,
    normalizeDiscourseApiKey,
    normalizeDiscourseApiUsername,
    normalizeDiscourseSiteUrl,
    packDiscourseCredentials,
    type DiscourseFetcher,
} from '@postdot/discourse'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { discourseConnectionBody, discourseConnectionResponse } from './models'

export function registerDiscoursePublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly discourseFetcher?: DiscourseFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/discourse/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: discourseConnectionBody,
            response: {
                200: discourseConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createDiscoursePublisherConnection',
                summary: 'Create a Discourse publisher connection',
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
                siteUrl = normalizeDiscourseSiteUrl(body.siteUrl)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_site_url',
                        message: 'The Discourse site URL is invalid',
                    },
                })
            }

            if (!isDiscourseApiUsername(body.apiUsername)) {
                return status(400, {
                    error: {
                        code: 'invalid_api_username',
                        message: 'The Discourse API username is invalid',
                    },
                })
            }
            const apiUsername = normalizeDiscourseApiUsername(body.apiUsername)

            if (!isDiscourseApiKey(body.apiKey)) {
                return status(400, {
                    error: {
                        code: 'invalid_api_key',
                        message: 'The Discourse API key is invalid',
                    },
                })
            }
            const apiKey = normalizeDiscourseApiKey(body.apiKey)

            let categoryId: number | undefined
            if (body.categoryId !== undefined) {
                if (!isDiscourseCategoryId(body.categoryId)) {
                    return status(400, {
                        error: {
                            code: 'invalid_category',
                            message: 'The Discourse category ID is invalid',
                        },
                    })
                }
                categoryId = body.categoryId
            }
            const packedCredentials = packDiscourseCredentials(apiUsername, apiKey)

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const discourse = createDiscoursePublisher({
                fetcher: options.discourseFetcher ?? createNetworkControlledFetcher(),
            })
            const verified = await discourse.verifyConnection({
                siteUrl,
                apiUsername,
                apiKey,
                ...(categoryId === undefined ? {} : { categoryId }),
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
                    'Discourse publisher connection verification failed'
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
                            code: 'invalid_category',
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
                            code: 'invalid_api_key',
                            message: 'The Discourse API key could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'Discourse could not verify the connection',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: DISCOURSE_PROVIDER,
                externalAccountId: verified.value.accountId,
                externalAccountName: verified.value.categoryName ?? verified.value.username,
                scopes: [],
                accessToken: packedCredentials,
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
                    accessToken: packedCredentials,
                    refreshToken: null,
                    expiresAt: null,
                })
                if (replaced.kind !== 'updated') {
                    return status(409, {
                        error: {
                            code: 'credential_exists',
                            message: 'The Discourse credential could not be updated',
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
                kind: DISCOURSE_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: verified.value.siteUrl,
                // The category lives on this connection destination (like a
                // Matrix room ID), never in the shared per-account credential,
                // so channels sharing one bot can target different categories.
                destination:
                    verified.value.categoryId === null
                        ? {
                              type: 'account' as const,
                              id: credentialExternalAccountId(
                                  savedCredential,
                                  verified.value.accountId
                              ),
                              name: verified.value.categoryName ?? verified.value.username,
                          }
                        : {
                              type: 'channel' as const,
                              id: String(verified.value.categoryId),
                              name: verified.value.categoryName ?? verified.value.username,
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
                              message: 'The Discourse connection could not be created',
                          },
                      })
            }

            options.onWorkScheduled?.()
            return { connection: connection.connection }
        }
    )
}

function credentialExternalAccountId(
    saved: Awaited<ReturnType<PublisherRuntime['credentialStore']['createPublisherCredential']>>,
    accountId: string
): string {
    if (saved.kind === 'created' || saved.kind === 'already_exists') {
        return saved.credential.externalAccountId
    }
    return accountId
}
