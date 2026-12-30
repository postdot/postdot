import { createNetworkControlledFetcher } from '@postdot/custom-http'
import {
    DAILYDEV_PROVIDER,
    createDailydevPublisher,
    isDailydevId,
    normalizeDailydevApiKey,
    type DailydevFetcher,
} from '@postdot/dailydev'
import type { AccessStore } from '@postdot/db'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import {
    dailydevConnectionBody,
    dailydevConnectionResponse,
    dailydevSquadListBody,
    dailydevSquadListResponse,
} from './models'

export function registerDailydevPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly dailydevFetcher?: DailydevFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher
    const paramsSchema = Type.Object({
        projectId: Type.String({ minLength: 1 }),
        channelId: Type.String({ minLength: 1 }),
    })

    function makePublisher() {
        return createDailydevPublisher({
            fetcher: options.dailydevFetcher ?? createNetworkControlledFetcher(),
        })
    }

    return app
        .post(
            '/api/projects/:projectId/channels/:channelId/publisher/dailydev/squads',
            {
                auth: true,
                params: paramsSchema,
                body: dailydevSquadListBody,
                response: {
                    200: dailydevSquadListResponse,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listDailydevSquads',
                    summary: 'List daily.dev squads available to a token',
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

                let apiKey: string
                try {
                    apiKey = normalizeDailydevApiKey(body.apiKey)
                } catch {
                    return status(400, {
                        error: {
                            code: 'invalid_api_key',
                            message: 'The daily.dev API token is invalid',
                        },
                    })
                }

                const result = await makePublisher().listSquads(
                    apiKey,
                    body.cursor === undefined ? {} : { cursor: body.cursor }
                )
                if (result.kind === 'failure') {
                    options.logger?.warn(
                        {
                            channelId: params.channelId,
                            projectId: params.projectId,
                            stage: 'squad_list',
                            outcome: result.outcome.type,
                        },
                        'daily.dev squad listing failed'
                    )
                    if (
                        result.outcome.type === 'permanent_failure' &&
                        (result.outcome.code === 'authentication_required' ||
                            result.outcome.code === 'forbidden' ||
                            result.outcome.code === 'invalid_input' ||
                            result.outcome.code === 'invalid_request')
                    ) {
                        return status(400, {
                            error: {
                                code: 'invalid_api_key',
                                message: 'The daily.dev API token could not be verified',
                            },
                        })
                    }
                    return status(503, {
                        error: {
                            code: 'provider_unavailable',
                            message: 'daily.dev could not list squads',
                        },
                    })
                }

                return {
                    squads: result.value.squads.map(squad => ({
                        id: squad.id,
                        name: squad.name,
                        handle: squad.handle,
                        role: squad.role,
                        apiPosting: squad.apiPosting,
                    })),
                    hasNextPage: result.value.hasNextPage,
                    cursor: result.value.cursor,
                }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/publisher/dailydev/connect',
            {
                auth: true,
                params: paramsSchema,
                body: dailydevConnectionBody,
                response: {
                    200: dailydevConnectionResponse,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'createDailydevPublisherConnection',
                    summary: 'Create a daily.dev publisher connection',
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

                let apiKey: string
                try {
                    apiKey = normalizeDailydevApiKey(body.apiKey)
                } catch {
                    return status(400, {
                        error: {
                            code: 'invalid_api_key',
                            message: 'The daily.dev API token is invalid',
                        },
                    })
                }

                // A reconnection that names no squad keeps the one the channel publishes to.
                const previous = existingConnection?.destination
                const squadId =
                    body.squadId?.trim() || (previous?.type === 'channel' ? previous.id : undefined)
                if (squadId !== undefined && squadId.length > 0 && !isDailydevId(squadId)) {
                    return status(400, {
                        error: {
                            code: 'invalid_destination',
                            message: 'The daily.dev squad identifier is invalid',
                        },
                    })
                }

                const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
                if (actorId === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }

                const dailydev = makePublisher()
                const account = await dailydev.getProfile(apiKey)
                if (account.kind === 'failure') {
                    options.logger?.warn(
                        {
                            channelId: params.channelId,
                            projectId: params.projectId,
                            stage: 'account_verification',
                            outcome: account.outcome.type,
                        },
                        'daily.dev publisher connection verification failed'
                    )
                    if (
                        account.outcome.type === 'permanent_failure' &&
                        (account.outcome.code === 'authentication_required' ||
                            account.outcome.code === 'forbidden' ||
                            account.outcome.code === 'invalid_input' ||
                            account.outcome.code === 'invalid_request')
                    ) {
                        return status(400, {
                            error: {
                                code: 'invalid_api_key',
                                message: 'The daily.dev API token could not be verified',
                            },
                        })
                    }
                    return status(503, {
                        error: {
                            code: 'provider_unavailable',
                            message: 'daily.dev could not verify the API token',
                        },
                    })
                }

                let destination: {
                    readonly type: 'account' | 'channel'
                    readonly id: string
                    readonly name: string
                } = {
                    type: 'account',
                    id: account.value.id,
                    name: account.value.name,
                }

                if (squadId !== undefined && squadId.length > 0) {
                    const squads = await dailydev.listSquads(apiKey)
                    if (squads.kind === 'failure') {
                        return status(503, {
                            error: {
                                code: 'provider_unavailable',
                                message: 'daily.dev could not verify the selected squad',
                            },
                        })
                    }
                    const selected = squads.value.squads.find(squad => squad.id === squadId)
                    if (selected === undefined) {
                        return status(400, {
                            error: {
                                code: 'invalid_destination',
                                message:
                                    'The selected daily.dev squad was not found for this token',
                            },
                        })
                    }
                    if (selected.apiPosting === false) {
                        return status(400, {
                            error: {
                                code: 'invalid_destination',
                                message: 'This daily.dev squad does not allow API posting',
                            },
                        })
                    }
                    destination = {
                        type: 'channel',
                        id: selected.id,
                        name: selected.name,
                    }
                }

                const savedCredential = await credentialStore.createPublisherCredential({
                    projectId: params.projectId,
                    connectedByActorId: actorId,
                    providerId: DAILYDEV_PROVIDER,
                    externalAccountId: account.value.id,
                    externalAccountName: account.value.username ?? account.value.name,
                    scopes: [],
                    accessToken: apiKey,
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
                        accessToken: apiKey,
                        refreshToken: null,
                        expiresAt: null,
                    })
                    if (replaced.kind !== 'updated') {
                        return status(409, {
                            error: {
                                code: 'credential_exists',
                                message: 'The daily.dev credential could not be updated',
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
                    kind: DAILYDEV_PROVIDER,
                    credentialId,
                    replaceNonActiveConnection,
                    destination,
                })
                if (connection.kind !== 'created') {
                    if (shouldRevokeCredentialOnFailure) {
                        await credentialStore.revokePublisherCredential(
                            params.projectId,
                            credentialId
                        )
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
                                  message: 'The daily.dev connection could not be created',
                              },
                          })
                }

                options.onWorkScheduled?.()
                return { connection: connection.connection }
            }
        )
}
