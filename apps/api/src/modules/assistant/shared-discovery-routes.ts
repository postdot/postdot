import type {
    InstallationLabsSettingsStore,
    SharedAssistantConversationStore,
    SharedAssistantMentionStore,
    SharedAssistantSearchStore,
} from '@postdot/db'
import { Type } from 'typebox'

import { requireLabsFeature } from '../labs/gate'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import {
    sharedActorOf,
    sharedAssistantOff,
    sharedForbidden,
    sharedId,
    sharedListedConversationSchema,
    sharedModelConnectionSchema,
    sharedNotFound,
    sharedNoticeSchema,
    presentConversation,
    presentSearchHit,
    sharedPersonSchema,
    sharedProjectRefusal,
    sharedSearchHitSchema,
    sharedUnavailable,
} from './shared-models'
import type { SharedRouteOptions } from './shared-routes'

/**
 * Discovery over shared Assistant conversations: title and committed-message search, the people
 * a message may mention, the mention inbox, and the project-qualified routes a project-restricted
 * key uses. Every read applies the Labs switch, live access and the key ceiling.
 */
export type SharedDiscoveryOptions = Pick<SharedRouteOptions, 'defaultSelection' | 'models'> & {
    readonly labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>
    readonly conversations?: SharedAssistantConversationStore
    readonly search?: SharedAssistantSearchStore
    readonly mentions?: SharedAssistantMentionStore
}

export function registerSharedAssistantDiscoveryRoutes<
    const Routes extends Record<string, unknown>,
>(app: AuthenticatedElysia<Routes>, options: SharedDiscoveryOptions) {
    const feature = 'shared-assistant-conversations'
    const conversations = options.conversations
    const store = options.search
    const mentions = options.mentions
    const missing = conversations === undefined || store === undefined || mentions === undefined
    const gate = () => requireLabsFeature(options.labsSettings, feature)

    return app
        .get(
            '/api/assistant/shared/search',
            {
                auth: true,
                query: Type.Object({
                    q: Type.String({ minLength: 1, maxLength: 200 }),
                    project: Type.Optional(sharedId),
                    channel: Type.Optional(sharedId),
                }),
                response: {
                    200: Type.Object({ results: Type.Array(sharedSearchHitSchema) }),
                    401: errorResponse,
                    403: sharedForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'searchSharedAssistantConversations',
                    summary: 'Search shared Assistant titles and committed messages',
                    description:
                        'The live scope and the key ceiling are applied before ranking, limiting or building a snippet, so an excluded conversation changes neither a result nor a count. A result carries its scope and a stable message anchor; opening it rechecks access.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, query, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                return {
                    results: (
                        await store.search(
                            sharedActorOf({
                                userId: user.id,
                                apiKeyId,
                                apiKeyPermissions,
                                apiKeyProjectIds,
                            }),
                            query.q,
                            {
                                ...(query.project === undefined
                                    ? {}
                                    : { projectId: query.project }),
                                ...(query.channel === undefined
                                    ? {}
                                    : { channelId: query.channel }),
                            }
                        )
                    ).map(hit => presentSearchHit(hit)),
                }
            }
        )
        .get(
            '/api/assistant/shared/models',
            {
                auth: true,
                response: {
                    200: Type.Object({
                        connections: Type.Array(sharedModelConnectionSchema),
                        default: Type.Union([
                            Type.Object({ connectionId: Type.String(), model: Type.String() }),
                            Type.Null(),
                        ]),
                    }),
                    401: errorResponse,
                    403: sharedForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listSharedAssistantModels',
                    summary: 'List the models a shared conversation can use',
                    description:
                        'The connections in use and their models, by id and name, with the one a new conversation starts on. No address or key is included. Answers 503 while no model is configured. Requires a session or an API key with conversation:read.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ status }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                const connections = [...((await options.models?.()) ?? [])]
                if (connections.length === 0) return status(503, sharedAssistantOff)
                return { connections, default: options.defaultSelection?.() ?? null }
            }
        )
        .get(
            '/api/assistant/shared/mention-candidates',
            {
                auth: true,
                query: Type.Object({ conversationId: sharedId }),
                response: {
                    200: Type.Object({ people: Type.Array(sharedPersonSchema) }),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listSharedAssistantMentionCandidates',
                    summary: 'List the people you may mention in a shared conversation',
                    description:
                        'Only people with live read access to the whole conversation are offered. A name in message text resolves to nothing without a server reference, and a mention neither joins the recipient nor invokes an agent.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, query, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const people = await mentions.candidates(
                    sharedActorOf({
                        userId: user.id,
                        apiKeyId,
                        apiKeyPermissions,
                        apiKeyProjectIds,
                    }),
                    query.conversationId
                )
                if (people === null) return status(404, sharedNotFound)
                return { people }
            }
        )
        .get(
            '/api/assistant/shared/inbox',
            {
                auth: true,
                query: Type.Object({
                    unread: Type.Optional(Type.Boolean()),
                    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
                }),
                response: {
                    200: Type.Object({
                        notices: Type.Array(sharedNoticeSchema),
                        unread: Type.Integer({ minimum: 0 }),
                    }),
                    401: errorResponse,
                    403: sharedForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listSharedAssistantMentions',
                    summary: 'Read your shared Assistant mention inbox',
                    description:
                        'In-app notices only: no email, push or automated reply. Every row and the unread count are filtered by live access and the Labs switch, so a revoked, detached or disabled conversation never counts.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, query, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const actor = sharedActorOf({
                    userId: user.id,
                    apiKeyId,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const notices = await mentions.inbox(actor, {
                    ...(query.unread === undefined ? {} : { unreadOnly: query.unread }),
                    ...(query.limit === undefined ? {} : { limit: query.limit }),
                })
                return { notices: notices ?? [], unread: (await mentions.unread(actor)) ?? 0 }
            }
        )
        .post(
            '/api/assistant/shared/inbox/read',
            {
                auth: true,
                body: Type.Object({
                    conversationId: Type.Optional(sharedId),
                    position: Type.Optional(Type.Integer({ minimum: 1 })),
                }),
                response: {
                    200: Type.Object({ marked: Type.Integer({ minimum: 0 }) }),
                    400: errorResponse,
                    401: errorResponse,
                    403: sharedForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'readSharedAssistantMentions',
                    summary: 'Mark shared Assistant mentions as read',
                    description:
                        'With a conversation and position, marks that notice. Without them, marks every readable notice of the caller.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, body, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                if ((body.conversationId === undefined) !== (body.position === undefined))
                    return status(400, {
                        error: {
                            code: 'invalid_mention',
                            message:
                                'Send conversationId and position together for one mention, or omit both to mark all as read.',
                        },
                    })
                const notice =
                    body.conversationId !== undefined && body.position !== undefined
                        ? { conversationId: body.conversationId, position: body.position }
                        : undefined
                return {
                    marked:
                        (await mentions.markRead(
                            sharedActorOf({
                                userId: user.id,
                                apiKeyId,
                                apiKeyPermissions,
                                apiKeyProjectIds,
                            }),
                            notice
                        )) ?? 0,
                }
            }
        )
        .get(
            '/api/projects/:projectId/assistant/shared/conversations',
            {
                auth: true,
                params: Type.Object({ projectId: sharedId }),
                query: Type.Object({
                    channel: Type.Optional(sharedId),
                    archived: Type.Optional(Type.Boolean()),
                    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
                }),
                response: {
                    200: Type.Object({
                        conversations: Type.Array(sharedListedConversationSchema),
                        nextCursor: Type.Union([Type.String(), Type.Null()]),
                    }),
                    401: errorResponse,
                    403: sharedForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listProjectSharedAssistantConversations',
                    summary: 'List shared Assistant conversations of one project',
                    description:
                        'The project-qualified route a project-restricted key uses. The key reads this project, and a conversation that also spans another project stays hidden until every project is readable.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({
                user,
                params,
                query,
                status,
                apiKeyId,
                apiKeyPermissions,
                apiKeyProjectIds,
            }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const refused = sharedProjectRefusal(params.projectId, apiKeyProjectIds)
                if (refused !== undefined) return status(403, refused)
                const page = await conversations.listPage(
                    sharedActorOf({
                        userId: user.id,
                        apiKeyId,
                        apiKeyPermissions,
                        apiKeyProjectIds,
                    }),
                    {
                        projectId: params.projectId,
                        ...(query.channel === undefined ? {} : { channelId: query.channel }),
                        ...(query.archived === undefined
                            ? {}
                            : { includeArchived: query.archived }),
                        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
                        ...(query.limit === undefined ? {} : { limit: query.limit }),
                    }
                )
                return {
                    conversations: (page?.conversations ?? []).map(row => presentConversation(row)),
                    nextCursor: page?.nextCursor ?? null,
                }
            }
        )
        .get(
            '/api/projects/:projectId/assistant/shared/search',
            {
                auth: true,
                params: Type.Object({ projectId: sharedId }),
                query: Type.Object({
                    q: Type.String({ minLength: 1, maxLength: 200 }),
                    channel: Type.Optional(sharedId),
                }),
                response: {
                    200: Type.Object({ results: Type.Array(sharedSearchHitSchema) }),
                    401: errorResponse,
                    403: sharedForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'searchProjectSharedAssistantConversations',
                    summary: 'Search shared Assistant conversations of one project',
                    description:
                        'The project-qualified search a project-restricted key uses. The live scope and the key ceiling still apply before ranking, limiting and snippets.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({
                user,
                params,
                query,
                status,
                apiKeyId,
                apiKeyPermissions,
                apiKeyProjectIds,
            }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const refused = sharedProjectRefusal(params.projectId, apiKeyProjectIds)
                if (refused !== undefined) return status(403, refused)
                return {
                    results: (
                        await store.search(
                            sharedActorOf({
                                userId: user.id,
                                apiKeyId,
                                apiKeyPermissions,
                                apiKeyProjectIds,
                            }),
                            query.q,
                            {
                                projectId: params.projectId,
                                ...(query.channel === undefined
                                    ? {}
                                    : { channelId: query.channel }),
                            }
                        )
                    ).map(hit => presentSearchHit(hit)),
                }
            }
        )
}
