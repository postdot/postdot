import type { AccessStore, ChannelConnectionLink } from '@postdot/db'
import { Type } from 'typebox'

import {
    connectionLinkInputSchema,
    connectionLinkStart,
    connectsThroughLink,
} from '../../providers/connection-links'
import type { ConnectionLinkService } from '../connect/service'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { errorResponse } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/**
 * Links that let a person connect an account without signing in to Postdot, asked for by an
 * agent, the CLI or the phone (SPEC-026). The page behind them lives in `modules/connect`.
 */

const linkSchema = Type.Object({
    id: Type.String(),
    channelId: Type.String(),
    providerId: Type.String(),
    state: Type.Union(
        [Type.Literal('waiting'), Type.Literal('connected'), Type.Literal('expired')],
        { description: 'waiting until somebody finishes the connection at the provider.' }
    ),
    lastOutcome: Type.Union([Type.String(), Type.Null()], {
        description:
            'How the last try ended, such as authorization_denied. The link can be tried again until it expires.',
    }),
    expiresAt: Type.Integer({ minimum: 0 }),
    createdAt: Type.Integer({ minimum: 0 }),
})

const channelParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    channelId: Type.String({ minLength: 1 }),
})

function toResponse(link: ChannelConnectionLink, now: number) {
    return {
        id: link.id,
        channelId: link.channelId,
        providerId: link.providerId,
        state:
            link.connectedAt !== null
                ? ('connected' as const)
                : link.expiresAt <= now
                  ? ('expired' as const)
                  : ('waiting' as const),
        lastOutcome: link.lastOutcome,
        expiresAt: link.expiresAt,
        createdAt: link.createdAt,
    }
}

const notFound = (message: string) => ({ error: { code: 'not_found', message } })

export function registerChannelConnectionLinkRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: {
        readonly links: ConnectionLinkService
        readonly manualStore: Pick<ManualStore, 'listChannels'>
        readonly access: AccessStore
        readonly connectionState: (
            projectId: string,
            channelId: string,
            userId: string
        ) => Promise<string | null>
        readonly now?: () => number
    }
) {
    const now = options.now ?? Date.now
    return app
        .post(
            '/api/projects/:projectId/channels/:channelId/connection-links',
            {
                auth: true,
                params: channelParams,
                body: Type.Optional(connectionLinkInputSchema),
                response: {
                    201: Type.Object({
                        link: linkSchema,
                        url: Type.String({
                            description:
                                'Shown once. The person opens it in any browser, without a Postdot account.',
                        }),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'createChannelConnectionLink',
                    summary: 'Create a link that connects an account to a channel',
                    tags: ['Channels'],
                    description:
                        'For providers whose accounts are approved on their own page: Bluesky, Facebook, Instagram, LinkedIn, Mastodon, X and YouTube. The link lasts 15 minutes, connects one account to this channel and gives no other access. Bluesky needs handle and Mastodon needs instanceUrl. Read the link to know when the account is connected. The other providers connect with a token.',
                },
            },
            async ({ apiKeyId, authMethod, body, params, set, status, user }) => {
                set.headers['cache-control'] = 'no-store'
                if (
                    !(await canAccessProjectRole({
                        access: options.access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                )
                    return status(403, forbiddenProjectMutation())
                const channel = (
                    await options.manualStore.listChannels(params.projectId, user.id)
                )?.find(item => item.id === params.channelId && item.state === 'active')
                if (channel === undefined) return status(404, notFound('Channel not found'))
                if (
                    channel.executionMode === 'manual' ||
                    channel.execution.kind !== 'built_in' ||
                    !connectsThroughLink(channel.execution.contractId)
                )
                    return status(400, {
                        error: {
                            code: 'invalid_input',
                            message: 'This channel does not connect through a link',
                        },
                    })
                const providerId = channel.execution.contractId
                const start = connectionLinkStart(providerId, body ?? {})
                if (start === null || 'missing' in start)
                    return status(400, {
                        error: {
                            code: 'invalid_input',
                            message: `Connecting this channel needs a valid ${start?.missing ?? 'input'}`,
                        },
                    })
                if (
                    (await options.connectionState(params.projectId, params.channelId, user.id)) ===
                    'active'
                )
                    return status(409, {
                        error: {
                            code: 'publisher_exists',
                            message: 'This channel already has a connected account',
                        },
                    })
                const { link, token } = await options.links.store.create({
                    ...params,
                    providerId,
                    input: start.body,
                    createdByUserId: user.id,
                    apiKeyId,
                })
                return status(201, {
                    link: toResponse(link, now()),
                    url: options.links.address(token),
                })
            }
        )
        .get(
            '/api/projects/:projectId/channels/:channelId/connection-links/:linkId',
            {
                auth: true,
                params: Type.Object({
                    ...channelParams.properties,
                    linkId: Type.String({ minLength: 1 }),
                }),
                response: {
                    200: Type.Object({ link: linkSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getChannelConnectionLink',
                    summary: 'Read whether a connection link was used',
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
                )
                    return status(403, forbiddenProjectMutation())
                const link = await options.links.store.get(
                    params.projectId,
                    params.channelId,
                    params.linkId
                )
                return link === null
                    ? status(404, notFound('Connection link not found'))
                    : { link: toResponse(link, now()) }
            }
        )
}
