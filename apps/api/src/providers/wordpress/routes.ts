import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    WORDPRESS_PROVIDER,
    createWordPressPublisher,
    isWordPressApplicationPassword,
    isWordPressUsername,
    normalizeWordPressApplicationPassword,
    normalizeWordPressSiteUrl,
    normalizeWordPressUsername,
    packWordPressCredentials,
    type WordPressFetcher,
} from '@postdot/wordpress'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { wordpressConnectionBody, wordpressConnectionResponse } from './models'

export function registerWordPressPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly wordpressFetcher?: WordPressFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/wordpress/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: wordpressConnectionBody,
            response: {
                200: wordpressConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createWordPressPublisherConnection',
                summary: 'Create a WordPress publisher connection',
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
                siteUrl = normalizeWordPressSiteUrl(body.siteUrl)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_site_url',
                        message: 'The WordPress site URL is invalid',
                    },
                })
            }

            if (!isWordPressUsername(body.username)) {
                return status(400, {
                    error: {
                        code: 'invalid_username',
                        message: 'The WordPress username is invalid',
                    },
                })
            }
            const username = normalizeWordPressUsername(body.username)

            if (!isWordPressApplicationPassword(body.applicationPassword)) {
                return status(400, {
                    error: {
                        code: 'invalid_application_password',
                        message: 'The WordPress application password is invalid',
                    },
                })
            }
            const applicationPassword = normalizeWordPressApplicationPassword(
                body.applicationPassword
            )
            const packedCredentials = packWordPressCredentials(username, applicationPassword)

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const wordpress = createWordPressPublisher({
                fetcher: options.wordpressFetcher ?? createNetworkControlledFetcher(),
            })
            const site = await wordpress.verifySite({ siteUrl, username, applicationPassword })
            if (site.kind === 'failure') {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'site_verification',
                        outcome: site.outcome.type,
                    },
                    'WordPress publisher connection verification failed'
                )
                if (
                    site.outcome.type === 'permanent_failure' &&
                    site.outcome.code === 'forbidden'
                ) {
                    return status(403, {
                        error: {
                            code: 'site_access_denied',
                            message: 'WordPress does not allow this user to publish posts',
                        },
                    })
                }
                if (
                    site.outcome.type === 'permanent_failure' &&
                    site.outcome.code === 'site_unreachable'
                ) {
                    return status(400, {
                        error: {
                            code: 'rest_api_unreachable',
                            message:
                                'Could not reach the WordPress REST API at that site URL. Check the site URL, subdirectory path, and permalink settings.',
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
                            code: 'invalid_application_password',
                            message: 'The WordPress application password could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'WordPress could not verify the site',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: WORDPRESS_PROVIDER,
                externalAccountId: site.value.userId,
                externalAccountName: site.value.siteName,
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
                            message: 'The WordPress credential could not be updated',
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
                kind: WORDPRESS_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: siteUrl,
                destination: {
                    type: 'account',
                    id: credentialExternalAccountId(savedCredential, site.value.userId),
                    name: site.value.siteName,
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
                              message: 'The WordPress connection could not be created',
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
