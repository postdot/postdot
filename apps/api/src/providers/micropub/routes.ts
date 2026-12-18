import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    MICROPUB_MAX_RESPONSE_BYTES,
    MICROPUB_PROVIDER,
    createMicropubPublisher,
    isMicropubAccessToken,
    normalizeMicropubAccessToken,
    normalizeMicropubEndpointUrl,
    type MicropubFetcher,
} from '@postdot/micropub'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { micropubConnectionBody, micropubConnectionResponse } from './models'

export function registerMicropubPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly micropubFetcher?: MicropubFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/micropub/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: micropubConnectionBody,
            response: {
                200: micropubConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createMicropubPublisherConnection',
                summary: 'Create a Micropub publisher connection',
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

            let endpointUrl: string
            try {
                endpointUrl = normalizeMicropubEndpointUrl(body.endpointUrl)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_endpoint_url',
                        message: 'The Micropub endpoint URL is invalid',
                    },
                })
            }

            if (!isMicropubAccessToken(body.accessToken)) {
                return status(400, {
                    error: {
                        code: 'invalid_access_token',
                        message: 'The Micropub access token is invalid',
                    },
                })
            }
            const accessToken = normalizeMicropubAccessToken(body.accessToken)

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const micropub = createMicropubPublisher({
                fetcher:
                    options.micropubFetcher ??
                    createNetworkControlledFetcher({
                        maxResponseBytes: MICROPUB_MAX_RESPONSE_BYTES,
                    }),
            })
            const verified = await micropub.verifyConnection({
                endpointUrl,
                accessToken,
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
                    'Micropub publisher connection verification failed'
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
                            code: 'invalid_endpoint_url',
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
                            message: 'The Micropub access token could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'Micropub could not verify the connection',
                    },
                })
            }

            const accountName = new URL(verified.value.endpointUrl).host
            // Scope the credential per channel: two channels on the same
            // Micropub host can hold different tokens, and reconnecting this
            // channel must never overwrite another channel's credential.
            const scopedAccountId = `${params.channelId}:${verified.value.endpointUrl}`
            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: MICROPUB_PROVIDER,
                externalAccountId: scopedAccountId,
                externalAccountName: accountName,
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
                            message: 'The Micropub credential could not be updated',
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
                kind: MICROPUB_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: verified.value.endpointUrl,
                destination: {
                    type: 'account' as const,
                    id: credentialExternalAccountId(savedCredential, scopedAccountId),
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
                              message: 'The Micropub connection could not be created',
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
