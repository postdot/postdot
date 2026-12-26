import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    PIXELFED_MAX_RESPONSE_BYTES,
    PIXELFED_PROVIDER,
    createPixelfedPublisher,
    isPixelfedAccessToken,
    normalizePixelfedAccessToken,
    normalizePixelfedInstanceUrl,
    type PixelfedFetcher,
} from '@postdot/pixelfed'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { hasUnsupportedEndpointPath } from '../endpoint-url'
import { pixelfedConnectionBody, pixelfedConnectionResponse } from './models'

export function registerPixelfedPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly pixelfedFetcher?: PixelfedFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/pixelfed/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: pixelfedConnectionBody,
            response: {
                200: pixelfedConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createPixelfedPublisherConnection',
                summary: 'Create a Pixelfed publisher connection',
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

            let instanceUrl: string
            try {
                instanceUrl = normalizePixelfedInstanceUrl(body.instanceUrl)
            } catch {
                if (hasUnsupportedEndpointPath(body.instanceUrl, normalizePixelfedInstanceUrl)) {
                    return status(400, {
                        error: {
                            code: 'endpoint_path_not_supported',
                            message:
                                'Pixelfed does not support a path in the server URL; enter only the site origin',
                        },
                    })
                }
                return status(400, {
                    error: {
                        code: 'invalid_instance_url',
                        message: 'The Pixelfed installation URL is invalid',
                    },
                })
            }

            if (!isPixelfedAccessToken(body.accessToken)) {
                return status(400, {
                    error: {
                        code: 'invalid_access_token',
                        message: 'The Pixelfed access token is invalid',
                    },
                })
            }
            const accessToken = normalizePixelfedAccessToken(body.accessToken)

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const pixelfed = createPixelfedPublisher({
                fetcher:
                    options.pixelfedFetcher ??
                    createNetworkControlledFetcher({
                        maxResponseBytes: PIXELFED_MAX_RESPONSE_BYTES,
                    }),
            })
            const account = await pixelfed.verifyAccount({ instanceUrl, accessToken })
            if (account.kind === 'failure') {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'account_verification',
                        outcome: account.outcome.type,
                        code: account.outcome.code,
                    },
                    'Pixelfed publisher connection verification failed'
                )
                if (
                    account.outcome.type === 'permanent_failure' &&
                    account.outcome.code === 'forbidden'
                ) {
                    return status(403, {
                        error: {
                            code: 'installation_access_denied',
                            message:
                                'The Pixelfed access token lacks the required permissions (read and write access)',
                        },
                    })
                }
                if (
                    account.outcome.type === 'permanent_failure' &&
                    account.outcome.code === 'installation_not_found'
                ) {
                    return status(400, {
                        error: {
                            code: 'api_unreachable',
                            message:
                                'Could not reach the Pixelfed API at that installation URL. Check the installation URL.',
                        },
                    })
                }
                if (
                    account.outcome.type === 'permanent_failure' &&
                    (account.outcome.code === 'unauthorized' ||
                        account.outcome.code === 'invalid_input')
                ) {
                    return status(400, {
                        error: {
                            code: 'invalid_access_token',
                            message: 'The Pixelfed access token could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'Pixelfed could not verify the account',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: PIXELFED_PROVIDER,
                externalAccountId: account.value.accountId,
                externalAccountName: account.value.displayName,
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
                            message: 'The Pixelfed credential could not be updated',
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
                kind: PIXELFED_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: instanceUrl,
                destination: {
                    type: 'account',
                    id: credentialExternalAccountId(savedCredential, account.value.accountId),
                    name: account.value.displayName,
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
                              message: 'The Pixelfed connection could not be created',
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
    userId: string
): string {
    if (saved.kind === 'created' || saved.kind === 'already_exists') {
        return saved.credential.externalAccountId
    }
    return userId
}
