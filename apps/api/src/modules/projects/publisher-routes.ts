import { isCustomHttpAuthentication } from '@postdot/core'
import { CUSTOM_HTTP_PUBLISHER_KIND, normalizeCustomHttpEndpoint } from '@postdot/custom-http'
import type { createManualStore, AccessStore } from '@postdot/db'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    preserveAuthenticatedRoutes,
    widenAuthenticatedElysia,
    type AuthenticatedElysia,
} from '../../plugins/auth'
import { readOAuthReadiness } from '../../providers/application-presentation'
import {
    registerProviderPublisherRoutes,
    type ProviderConnectionFetchers,
} from '../../providers/routes'
import type { PublisherRuntime } from '../publishers/runtime'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { createChannelAccessPolicy } from './channel-access-policy'
import { registerChannelComposerRoutes } from './channel-composer-routes'
import {
    errorResponse,
    customHttpConnectionBody,
    customHttpConnectionResponse,
    projectParams,
    publisherConnectionsSchema,
    publisherDisconnectedSchema,
} from './models'

export function registerPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly channels: Pick<
            ReturnType<typeof createManualStore>,
            'listChannels' | 'sharedChannels'
        >
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly now?: () => number
    } & ProviderConnectionFetchers
) {
    const { publisherStore } = publisher
    const routes = app
        .get(
            '/api/projects/:projectId/publishers',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: publisherConnectionsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listProjectPublishers',
                    summary: 'List connected publishers in a project',
                    tags: ['Channels'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                const connections = await publisherStore.listPublisherConnections(
                    params.projectId,
                    user.id
                )
                if (connections === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const canEdit = await canAccessProjectRole({
                    access: options.access,
                    authMethod,
                    minimumRole: 'editor',
                    projectId: params.projectId,
                    userId: user.id,
                })
                const presented = canEdit
                    ? connections
                    : connections.map(connection => {
                          if (connection.endpointUrl === null) return connection
                          try {
                              return {
                                  ...connection,
                                  endpointUrl: new URL(connection.endpointUrl).origin,
                              }
                          } catch {
                              return { ...connection, endpointUrl: null }
                          }
                      })

                return {
                    connections: presented,
                    oauthReadiness: await readOAuthReadiness(publisher),
                }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/publisher/custom-http/connect',
            {
                auth: true,
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    channelId: Type.String({ minLength: 1 }),
                }),
                body: customHttpConnectionBody,
                response: {
                    200: customHttpConnectionResponse,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'createCustomHttpPublisherConnection',
                    summary: 'Create a custom HTTP publisher connection',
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

                let endpoint: ReturnType<typeof normalizeCustomHttpEndpoint>
                try {
                    endpoint = normalizeCustomHttpEndpoint(body.endpointUrl)
                } catch {
                    return status(400, {
                        error: {
                            code: 'invalid_endpoint_url',
                            message:
                                'The custom HTTP endpoint must be a valid HTTP or HTTPS URL without credentials, query, or fragment',
                        },
                    })
                }
                if (!isCustomHttpAuthentication(body.authentication)) {
                    return status(400, {
                        error: {
                            code: 'invalid_authentication',
                            message: 'The custom HTTP authentication configuration is invalid',
                        },
                    })
                }

                const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
                if (actorId === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }

                const credential = await publisher.credentialStore.createPublisherCredential({
                    projectId: params.projectId,
                    connectedByActorId: actorId,
                    providerId: CUSTOM_HTTP_PUBLISHER_KIND,
                    externalAccountId: crypto.randomUUID(),
                    externalAccountName: body.externalAccountName ?? endpoint.hostname,
                    scopes: [],
                    accessToken: body.secret,
                    expiresAt: null,
                })
                if (credential.kind !== 'created') {
                    return status(409, {
                        error: {
                            code: 'credential_exists',
                            message: 'The custom HTTP credential could not be created',
                        },
                    })
                }

                const normalizedEndpointPath = endpoint.url.pathname.replace(/\/+$/, '')
                const connection = await publisherStore.createPublisherConnection({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    subjectId: user.id,
                    kind: CUSTOM_HTTP_PUBLISHER_KIND,
                    credentialId: credential.credential.id,
                    endpointUrl: `${endpoint.url.origin}${normalizedEndpointPath}`,
                    authentication: body.authentication,
                    replaceNonActiveConnection,
                })
                if (connection.kind !== 'created') {
                    await publisher.credentialStore.revokePublisherCredential(
                        params.projectId,
                        credential.credential.id
                    )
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
                                  message: 'The custom HTTP connection could not be created',
                              },
                          })
                }

                options.onWorkScheduled?.()
                return { connection: connection.connection }
            }
        )

    const providerOptions = {
        ...options,
        canManageChannel: async (projectId: string, channelId: string, userId: string) => {
            const ctx = await options.channels.sharedChannels.contextFor({
                contextProjectId: projectId,
                subjectId: userId,
                authorization: createChannelAccessPolicy({
                    access: options.access,
                    userId,
                    authMethod: 'session',
                    apiKeyProjectIds: undefined,
                    apiKeyPermissions: undefined,
                }),
            })
            return (
                ctx !== null &&
                (await options.channels.sharedChannels.getCadence(ctx, channelId))?.canManage ===
                    true
            )
        },
    }

    const withProviderRoutes = registerProviderPublisherRoutes(
        widenAuthenticatedElysia(routes),
        publisher,
        providerOptions
    )
    const withDisconnect = widenAuthenticatedElysia(withProviderRoutes).delete(
        '/api/projects/:projectId/channels/:channelId/publisher',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            response: {
                200: publisherDisconnectedSchema,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
            },
            detail: {
                operationId: 'disconnectProjectPublisher',
                summary: 'Disconnect the publisher from a project channel',
                tags: ['Channels'],
            },
        },
        async ({ authMethod, params, status, user }) => {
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
            const result = await publisherStore.disconnectPublisherConnection({
                projectId: params.projectId,
                channelId: params.channelId,
                subjectId: user.id,
            })

            if (result.kind === 'not_found') {
                return status(404, {
                    error: { code: 'not_found', message: 'Publisher not found' },
                })
            }

            if (result.kind === 'active_work') {
                return status(409, {
                    error: {
                        code: 'publisher_has_active_work',
                        message: 'The publisher cannot be disconnected while work is active',
                    },
                })
            }

            return { disconnected: true as const }
        }
    )

    const withComposerRoutes = registerChannelComposerRoutes(
        widenAuthenticatedElysia(withDisconnect),
        publisher,
        {
            access: options.access,
            channels: options.channels,
            ...(options.composerFetcher === undefined
                ? {}
                : { composerFetcher: options.composerFetcher }),
            ...(options.now === undefined ? {} : { now: options.now }),
        }
    )
    return preserveAuthenticatedRoutes<
        (typeof routes)['~Routes'] &
            (typeof withProviderRoutes)['~Routes'] &
            (typeof withDisconnect)['~Routes'] &
            (typeof withComposerRoutes)['~Routes']
    >(withComposerRoutes)
}
