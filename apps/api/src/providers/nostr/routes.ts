import type { AccessStore } from '@postdot/db'
import {
    NOSTR_PROVIDER,
    createNostrPublisher,
    formatNostrRelayList,
    normalizeNostrPrivateKey,
    normalizeNostrRelayList,
    type NostrPublisherOptions,
} from '@postdot/nostr'
import type { Logger } from 'pino'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse } from '../../modules/projects/models'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { AuthenticatedElysia } from '../../plugins/auth'
import { nostrConnectionBody, nostrConnectionResponse } from './models'

export function registerNostrPublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: {
        readonly access: AccessStore
        readonly logger?: Logger
        readonly onWorkScheduled?: () => void
        readonly nostrPublisherOptions?: NostrPublisherOptions
    }
) {
    const { credentialStore, publisherStore } = publisher

    return app.post(
        '/api/projects/:projectId/channels/:channelId/publisher/nostr/connect',
        {
            auth: true,
            params: Type.Object({
                projectId: Type.String({ minLength: 1 }),
                channelId: Type.String({ minLength: 1 }),
            }),
            body: nostrConnectionBody,
            response: {
                200: nostrConnectionResponse,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'createNostrPublisherConnection',
                summary: 'Create a Nostr publisher connection',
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

            let relays: readonly string[]
            try {
                relays = normalizeNostrRelayList(body.relays)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_relays',
                        message:
                            'Enter one to ten public wss relay addresses, such as wss://relay.damus.io',
                    },
                })
            }

            let privateKey: string
            try {
                privateKey = normalizeNostrPrivateKey(body.privateKey)
            } catch {
                return status(400, {
                    error: {
                        code: 'invalid_private_key',
                        message: 'The Nostr private key is invalid',
                    },
                })
            }

            const actorId = await publisherStore.getProjectActorId(params.projectId, user.id)
            if (actorId === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }

            const account = await createNostrPublisher(
                options.nostrPublisherOptions ?? {}
            ).verifyAccount({ privateKey, relays })
            if (account.kind === 'failure') {
                options.logger?.warn(
                    {
                        channelId: params.channelId,
                        projectId: params.projectId,
                        stage: 'identity_verification',
                        outcome: account.outcome.type,
                        code: account.outcome.code,
                    },
                    'Nostr publisher connection verification failed'
                )
                if (account.outcome.type === 'permanent_failure') {
                    const relaysRejected = account.outcome.code === 'no_relays'
                    return status(400, {
                        error: {
                            code: relaysRejected ? 'invalid_relays' : 'invalid_private_key',
                            message: relaysRejected
                                ? 'The Nostr relay addresses are invalid'
                                : 'The Nostr private key could not be verified',
                        },
                    })
                }
                return status(503, {
                    error: {
                        code: 'provider_unavailable',
                        message: 'The Nostr relays could not be reached',
                    },
                })
            }

            const savedCredential = await credentialStore.createPublisherCredential({
                projectId: params.projectId,
                connectedByActorId: actorId,
                providerId: NOSTR_PROVIDER,
                externalAccountId: account.value.npub,
                externalAccountName: account.value.displayName,
                scopes: [],
                accessToken: privateKey,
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
                    accessToken: privateKey,
                    refreshToken: null,
                    expiresAt: null,
                })
                if (replaced.kind !== 'updated') {
                    return status(409, {
                        error: {
                            code: 'credential_exists',
                            message: 'The Nostr credential could not be updated',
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
                kind: NOSTR_PROVIDER,
                credentialId,
                replaceNonActiveConnection,
                endpointUrl: formatNostrRelayList(relays),
                destination: {
                    type: 'account',
                    id: account.value.npub,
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
                              message: 'The Nostr connection could not be created',
                          },
                      })
            }

            options.onWorkScheduled?.()
            return { connection: connection.connection }
        }
    )
}
