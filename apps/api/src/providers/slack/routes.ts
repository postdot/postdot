import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    SLACK_PROVIDER,
    createSlackPublisher,
    normalizeSlackBotToken,
    normalizeSlackChannelId,
    type SlackFetcher,
} from '@postdot/slack'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { slackConnectionBody, slackConnectionResponse } from './models'

export function registerSlackPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly slackFetcher?: SlackFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/slack/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: slackConnectionBody,
            response: {
                200: slackConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createSlackPublisherConnection',
                summary: 'Create a Slack publisher connection',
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

            let channelId: string
            try {
                channelId = normalizeSlackChannelId(body.channelId)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_destination',
                        message: 'The Slack channel ID must start with C, G or D',
                    },
                })
            }

            let botToken: string
            try {
                botToken = normalizeSlackBotToken(body.botToken)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_connection',
                        message: 'The Slack bot token is invalid',
                    },
                })
            }

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const slack = createSlackPublisher({
                fetcher: options.slackFetcher ?? createNetworkControlledFetcher(),
            })
            const verified = await slack.verifyConnection({ botToken, channelId })
            if (verified.kind === 'failure') {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'connection_verification',
                        outcome: verified.outcome.type,
                        code: verified.outcome.code,
                    },
                    'Slack publisher connection verification failed'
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
                    verified.outcome.code === 'invalid_request'
                ) {
                    return status(400, {
                        error: {
                            code: 'invalid_channel',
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
                            code: 'invalid_token',
                            message: 'The Slack bot token could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'Slack could not verify the connection',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: SLACK_PROVIDER,
                externalAccountId: verified.value.accountId,
                externalAccountName: verified.value.username,
                scopes: [],
                accessToken: botToken,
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
                    accessToken: botToken,
                    refreshToken: null,
                    expiresAt: null,
                })
                if (replaced.kind !== 'updated') {
                    return status(409, {
                        error: {
                            code: 'credential_exists',
                            message: 'The Slack credential could not be updated',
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
                kind: SLACK_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: verified.value.teamUrl,
                destination: {
                    type: 'channel',
                    id: verified.value.channelId,
                    name: verified.value.channelName,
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
                              message: 'The Slack connection could not be created',
                          },
                      })
            }

            options.onWorkScheduled?.()
            return { connection: connection.connection }
        }
    )
}
