import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    HASHNODE_PROVIDER,
    createHashnodePublisher,
    isHashnodeAccessToken,
    normalizeHashnodePublicationHost,
    type HashnodeFetcher,
} from '@postdot/hashnode'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { hashnodeConnectionBody, hashnodeConnectionResponse } from './models'

export function registerHashnodePublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly hashnodeFetcher?: HashnodeFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/hashnode/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: hashnodeConnectionBody,
            response: {
                200: hashnodeConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createHashnodePublisherConnection',
                summary: 'Create a Hashnode publisher connection',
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

            let publicationHost: string
            try {
                publicationHost = normalizeHashnodePublicationHost(body.publicationHost)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_publication_host',
                        message: 'The Hashnode publication host is invalid',
                    },
                })
            }

            if (!isHashnodeAccessToken(body.accessToken)) {
                return status(400, {
                    error: {
                        code: 'invalid_access_token',
                        message: 'The Hashnode Personal Access Token is invalid',
                    },
                })
            }
            const accessToken = body.accessToken.trim()

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const hashnode = createHashnodePublisher({
                fetcher: options.hashnodeFetcher ?? createNetworkControlledFetcher(),
            })
            const publication = await hashnode.verifyPublication({ publicationHost, accessToken })
            if (publication.kind === 'failure') {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'publication_verification',
                        outcome: publication.outcome.type,
                    },
                    'Hashnode publisher connection verification failed'
                )
                if (
                    publication.outcome.type === 'permanent_failure' &&
                    publication.outcome.code === 'forbidden'
                ) {
                    return status(403, {
                        error: {
                            code: 'publication_access_denied',
                            message:
                                'Hashnode does not allow this account to publish to the publication',
                        },
                    })
                }
                if (
                    publication.outcome.type === 'permanent_failure' &&
                    (publication.outcome.code === 'authentication_required' ||
                        publication.outcome.code === 'invalid_input')
                ) {
                    return status(400, {
                        error: {
                            code: 'invalid_access_token',
                            message: 'The Hashnode Personal Access Token could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'Hashnode could not verify the publication',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: HASHNODE_PROVIDER,
                externalAccountId: publication.value.publicationId,
                externalAccountName: publication.value.title,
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
                            message: 'The Hashnode credential could not be updated',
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
                kind: HASHNODE_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: publicationHost,
                destination: {
                    type: 'account',
                    id: credentialExternalAccountId(
                        savedCredential,
                        publication.value.publicationId
                    ),
                    name: publication.value.title,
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
                              message: 'The Hashnode connection could not be created',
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
    publicationId: string
): string {
    if (saved.kind === 'created' || saved.kind === 'already_exists') {
        return saved.credential.externalAccountId
    }
    return publicationId
}
