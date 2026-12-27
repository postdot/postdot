import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    MISSKEY_MAX_RESPONSE_BYTES,
    MISSKEY_PROVIDER,
    createMisskeyPublisher,
    isMisskeyAccessToken,
    normalizeMisskeyAccessToken,
    normalizeMisskeySiteUrl,
    type MisskeyFetcher,
} from '@postdot/misskey'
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
import { misskeyConnectionBody, misskeyConnectionResponse } from './models'

export function registerMisskeyPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly misskeyFetcher?: MisskeyFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/misskey/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: misskeyConnectionBody,
            response: {
                200: misskeyConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createMisskeyPublisherConnection',
                summary: 'Create a Misskey publisher connection',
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
                siteUrl = normalizeMisskeySiteUrl(body.siteUrl)
            } catch {
                if (hasUnsupportedEndpointPath(body.siteUrl, normalizeMisskeySiteUrl)) {
                    return status(400, {
                        error: {
                            code: 'endpoint_path_not_supported',
                            message:
                                'Misskey does not support a path in the server URL; enter only the site origin',
                        },
                    })
                }
                return status(400, {
                    error: {
                        code: 'invalid_site_url',
                        message: 'The Misskey site URL is invalid',
                    },
                })
            }

            if (!isMisskeyAccessToken(body.accessToken)) {
                return status(400, {
                    error: {
                        code: 'invalid_access_token',
                        message: 'The Misskey access token is invalid',
                    },
                })
            }
            const accessToken = normalizeMisskeyAccessToken(body.accessToken)

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const misskey = createMisskeyPublisher({
                fetcher:
                    options.misskeyFetcher ??
                    createNetworkControlledFetcher({
                        maxResponseBytes: MISSKEY_MAX_RESPONSE_BYTES,
                    }),
            })
            const site = await misskey.verifyAccount({ siteUrl, accessToken })
            if (site.kind === 'failure') {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'site_verification',
                        outcome: site.outcome.type,
                        code: site.outcome.code,
                    },
                    'Misskey publisher connection verification failed'
                )
                if (
                    site.outcome.type === 'permanent_failure' &&
                    site.outcome.code === 'forbidden'
                ) {
                    return status(403, {
                        error: {
                            code: 'site_access_denied',
                            message:
                                'The Misskey access token lacks the required permissions (read:account and write:notes)',
                        },
                    })
                }
                if (
                    site.outcome.type === 'permanent_failure' &&
                    site.outcome.code === 'site_not_found'
                ) {
                    return status(400, {
                        error: {
                            code: 'api_unreachable',
                            message:
                                'Could not reach the Misskey API at that server URL. Check the server URL.',
                        },
                    })
                }
                if (
                    site.outcome.type === 'permanent_failure' &&
                    (site.outcome.code === 'authentication_required' ||
                        site.outcome.code === 'invalid_input' ||
                        site.outcome.code === 'invalid_request')
                ) {
                    return status(400, {
                        error: {
                            code: 'invalid_access_token',
                            message: 'The Misskey access token could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'Misskey could not verify the account',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: MISSKEY_PROVIDER,
                externalAccountId: site.value.accountId,
                externalAccountName: site.value.displayName,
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
                            message: 'The Misskey credential could not be updated',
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
                kind: MISSKEY_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: siteUrl,
                destination: {
                    type: 'account',
                    id: credentialExternalAccountId(savedCredential, site.value.accountId),
                    name: site.value.displayName,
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
                              message: 'The Misskey connection could not be created',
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
