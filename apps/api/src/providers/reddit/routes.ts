import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore } from '@postdot/db'
import {
    REDDIT_MAX_RESPONSE_BYTES,
    REDDIT_PROVIDER,
    createRedditPublisher,
    normalizeRedditAccessToken,
    normalizeRedditSubreddit,
    type RedditFetcher,
} from '@postdot/reddit'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { redditConnectionBody, redditConnectionResponse } from './models'

export function registerRedditPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly redditFetcher?: RedditFetcher
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/reddit/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: redditConnectionBody,
            response: {
                200: redditConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createRedditPublisherConnection',
                summary: 'Create a Reddit publisher connection',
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

            let subreddit: string
            try {
                subreddit = normalizeRedditSubreddit(body.subreddit)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_subreddit',
                        message:
                            'Enter a subreddit name with 3 to 21 letters, digits, or underscores',
                    },
                })
            }

            let accessToken: string
            try {
                accessToken = normalizeRedditAccessToken(body.accessToken)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_access_token',
                        message: 'The Reddit access token is invalid',
                    },
                })
            }

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const reddit = createRedditPublisher({
                fetcher:
                    options.redditFetcher ??
                    createNetworkControlledFetcher({
                        maxResponseBytes: REDDIT_MAX_RESPONSE_BYTES,
                    }),
            })
            const verified = await reddit.verifyConnection({ accessToken, subreddit })
            if (verified.kind === 'failure') {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'connection_verification',
                        outcome: verified.outcome.type,
                        code: verified.outcome.code,
                    },
                    'Reddit publisher connection verification failed'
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
                    verified.outcome.code === 'invalid_content'
                ) {
                    return status(400, {
                        error: {
                            code: 'invalid_subreddit',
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
                            message: 'The Reddit access token could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'Reddit could not verify the connection',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: REDDIT_PROVIDER,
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
                            message: 'The Reddit credential could not be updated',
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
                kind: REDDIT_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: null,
                destination: {
                    type: 'channel',
                    id: verified.value.subreddit,
                    name: verified.value.subredditName ?? `r/${verified.value.subreddit}`,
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
                              message: 'The Reddit connection could not be created',
                          },
                      })
            }

            options.onWorkScheduled?.()
            return { connection: connection.connection }
        }
    )
}
