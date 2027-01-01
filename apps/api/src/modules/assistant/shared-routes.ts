import { sharedAssistantMaxProjects } from '@postdot/core'
import type {
    InstallationLabsSettingsStore,
    SharedAssistantApprovalStore,
    SharedAssistantConversationStore,
    SharedAssistantTurnStore,
} from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import { keepResponseAliveBeyondIdleTimeout } from '../../serving'
import { labsFeatureDisabledError, requireLabsFeature } from '../labs/gate'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import {
    sharedActorOf,
    sharedForbidden,
    sharedAssistantOff,
    sharedConflict,
    sharedConversationSchema,
    sharedId,
    sharedListedConversationSchema,
    nullableText,
    sharedMessageSchema,
    presentConversation,
    sharedNotFound,
    sharedPrincipalOf,
    sharedSessionRequired,
    sharedStatusSchema,
    sharedUnavailable,
    type SharedModelConnection,
} from './shared-models'

/**
 * The shared Assistant conversation contract (SPEC-021 step 4): list, get and history, create,
 * join and leave, send, status and stop, rename, model and scope, archive and restore, delete,
 * approvals and live updates.
 *
 * Every route checks the `shared-assistant-conversations` Labs switch first, then live audience
 * and the authenticated key's ceiling. A conversation the caller may not read answers with the
 * same hidden not-found as every other inaccessible resource.
 */

const feature = 'shared-assistant-conversations'

export type SharedRouteOptions = {
    readonly labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>
    /** Whether the Assistant itself is configured; history stays readable while it is off. */
    readonly configured: () => boolean
    /**
     * The installation's default connection and model. Create falls back to it when the caller
     * names neither, exactly as a private conversation does.
     */
    readonly defaultSelection?: () =>
        | { readonly connectionId: string; readonly model: string }
        | undefined
    /** What a conversation can be switched to: the connections in use, and their models. */
    readonly models?: () => Promise<readonly SharedModelConnection[]>
    readonly conversations?: SharedAssistantConversationStore
    readonly turns?: SharedAssistantTurnStore
    readonly approvals?: SharedAssistantApprovalStore
    /** Asks the shared Assistant worker to poll now, after a turn or approval lands. */
    readonly wake?: () => void
    /** Rechecks that the caller's session is still valid while an event stream stays open. */
    readonly isSessionActive?: (request: Request, userId: string) => Promise<boolean>
    /** Aborted when the server starts shutting down, ending open SSE streams at once. */
    readonly shutdownSignal?: AbortSignal
}

export function registerSharedAssistantRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: SharedRouteOptions
) {
    const store = options.conversations
    const turns = options.turns
    const approvals = options.approvals
    const missing = store === undefined || turns === undefined || approvals === undefined
    const gate = () => requireLabsFeature(options.labsSettings, feature)

    const routeGroup1 = app
        .get(
            '/api/assistant/shared/conversations',
            {
                auth: true,
                query: Type.Object({
                    project: Type.Optional(sharedId),
                    channel: Type.Optional(sharedId),
                    archived: Type.Optional(Type.Boolean()),
                }),
                response: {
                    200: Type.Object({ conversations: Type.Array(sharedListedConversationSchema) }),
                    401: errorResponse,
                    403: sharedForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listSharedAssistantConversations',
                    summary: 'List the shared Assistant conversations you can read',
                    description:
                        'Returns every shared conversation whose whole scope history you satisfy, with its current scope. A project or channel narrows the list. Requires a session or an API key with conversation:read, and the shared-assistant-conversations Labs feature.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, query, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const rows = await store.list(
                    sharedActorOf({
                        userId: user.id,
                        apiKeyId,
                        apiKeyPermissions,
                        apiKeyProjectIds,
                    }),
                    {
                        ...(query.project === undefined ? {} : { projectId: query.project }),
                        ...(query.channel === undefined ? {} : { channelId: query.channel }),
                        ...(query.archived === undefined
                            ? {}
                            : { includeArchived: query.archived }),
                    }
                )
                return { conversations: (rows ?? []).map(row => presentConversation(row)) }
            }
        )
        .post(
            '/api/assistant/shared/conversations',
            {
                auth: true,
                body: Type.Object({
                    title: Type.String({ minLength: 1, maxLength: 200 }),
                    connectionId: Type.Optional(sharedId),
                    model: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                    reasoningLevel: Type.Optional(Type.Union([Type.String(), Type.Null()])),
                    projectId: Type.Optional(sharedId),
                    channelId: Type.Optional(sharedId),
                    projectIds: Type.Optional(
                        Type.Array(sharedId, { minItems: 2, maxItems: sharedAssistantMaxProjects })
                    ),
                }),
                response: {
                    201: Type.Object({ conversation: sharedConversationSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'createSharedAssistantConversation',
                    summary: 'Start a shared Assistant conversation',
                    description:
                        'Creates an empty history in one project, on one channel of a project, or across every project named. Omit connectionId and model to use the installation default. The audience is fixed at creation and only shrinks afterwards. Requires conversation:write on a project you can edit.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, body, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const scope =
                    body.projectIds !== undefined
                        ? { kind: 'cross_project' as const, projectIds: body.projectIds }
                        : body.channelId !== undefined && body.projectId !== undefined
                          ? {
                                kind: 'channel' as const,
                                projectId: body.projectId,
                                channelId: body.channelId,
                            }
                          : body.projectId !== undefined
                            ? { kind: 'project' as const, projectId: body.projectId }
                            : null
                if (scope === null)
                    return status(400, {
                        error: {
                            code: 'invalid_scope',
                            message: 'Name projectId, projectId with channelId, or projectIds',
                        },
                    })
                // Connection and model are a pair: naming one side alone could store a pair
                // that does not exist, and every later turn would fail model_unavailable.
                if ((body.connectionId === undefined) !== (body.model === undefined))
                    return status(400, {
                        error: {
                            code: 'invalid_selection',
                            message:
                                'Name connectionId and model together, or neither to use the installation default.',
                        },
                    })
                const fallback = options.defaultSelection?.()
                const connectionId = body.connectionId ?? fallback?.connectionId
                const model = body.model ?? fallback?.model
                if (connectionId === undefined || model === undefined)
                    return status(503, sharedAssistantOff)
                const actor = sharedActorOf({
                    userId: user.id,
                    apiKeyId,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const created = await store.create(
                    actor,
                    {
                        title: body.title,
                        connectionId,
                        model,
                        reasoningLevel: body.reasoningLevel ?? null,
                        scope,
                    },
                    Date.now()
                )
                const conversation = created === null ? null : await store.read(actor, created)
                if (conversation === null)
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'No project you can edit is in this scope',
                        },
                    })
                return status(201, { conversation: presentConversation(conversation) })
            }
        )
        .get(
            '/api/assistant/shared/conversations/:conversationId',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                response: {
                    200: Type.Object({
                        conversation: sharedConversationSchema,
                        status: sharedStatusSchema(),
                        canStopOthers: Type.Boolean(),
                        participants: Type.Array(
                            Type.Object({
                                id: sharedId,
                                name: Type.String(),
                                image: nullableText,
                            })
                        ),
                    }),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getSharedAssistantConversation',
                    summary: 'Read one shared Assistant conversation',
                    description:
                        'Returns the conversation, the permissions the caller holds and the live turn status with its durable event cursor.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const actor = sharedActorOf({
                    userId: user.id,
                    apiKeyId,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const conversation = await store.read(actor, params.conversationId)
                if (conversation === null) return status(404, sharedNotFound)
                const status_ = await turns.status(
                    sharedPrincipalOf({ userId: user.id, apiKeyId }),
                    params.conversationId
                )
                const participants = await store.participants(actor, params.conversationId)
                if (status_ === null || participants === null) return status(404, sharedNotFound)
                return {
                    conversation: presentConversation(conversation),
                    canStopOthers: conversation.canStopOthers,
                    participants,
                    status: {
                        running: status_?.running ?? null,
                        queued: status_?.queued ?? [],
                        approvals: visibleCards(
                            status_?.approvals ?? [],
                            status_?.running?.authorId ?? null,
                            user.id
                        ),
                        cursor: status_?.cursor ?? 0,
                    },
                }
            }
        )
        .get(
            '/api/assistant/shared/conversations/:conversationId/messages',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                query: Type.Object({ after: Type.Optional(Type.Integer({ minimum: 0 })) }),
                response: {
                    200: Type.Object({
                        messages: Type.Array(sharedMessageSchema),
                        cursor: Type.Integer({ minimum: 0 }),
                    }),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getSharedAssistantConversationHistory',
                    summary: 'Read shared Assistant history from a stable cursor',
                    description:
                        'Returns committed messages after the given server order position. A partial answer of a stopped turn is labelled incomplete and is never model input. Requires conversation:read.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, query, status, apiKeyId }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const messages = await turns.history(
                    sharedPrincipalOf({ userId: user.id, apiKeyId }),
                    params.conversationId,
                    query.after ?? 0
                )
                if (messages === null) return status(404, sharedNotFound)
                return {
                    messages: messages.map(message => ({ ...message, author: message.author })),
                    cursor: messages.at(-1)?.position ?? query.after ?? 0,
                }
            }
        )
        .post(
            '/api/assistant/shared/conversations/:conversationId/messages',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                body: Type.Object({
                    sendId: Type.String({ minLength: 1, maxLength: 200 }),
                    content: Type.String({ minLength: 1, maxLength: 100_000 }),
                }),
                response: {
                    201: Type.Object({ messageId: Type.String(), position: Type.Integer() }),
                    400: errorResponse,
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    409: errorResponse,
                    429: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'sendSharedAssistantMessage',
                    summary: 'Send a message to a shared Assistant conversation',
                    description:
                        'Admits one message in server order and answers with the same result when the same sendId repeats. Reusing a sendId with different content conflicts. A full queue is retryable. Requires conversation:write in a project of the conversation.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, body, status, apiKeyId }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const result = await turns.admit(
                    sharedPrincipalOf({ userId: user.id, apiKeyId }),
                    params.conversationId,
                    body.sendId,
                    body.content
                )
                switch (result.kind) {
                    case 'accepted':
                        options.wake?.()
                        return status(201, { messageId: result.id, position: result.position })
                    case 'disabled':
                        return status(403, labsFeatureDisabledError(feature))
                    case 'not_found':
                        return status(404, sharedNotFound)
                    case 'forbidden':
                        return status(403, {
                            error: {
                                code: 'forbidden',
                                message: 'You cannot post in this conversation',
                            },
                        })
                    case 'conflict':
                        return status(
                            409,
                            sharedConflict('That send id already carries other content')
                        )
                    case 'invalid':
                        return status(400, {
                            error: { code: 'invalid_message', message: 'Expected a message' },
                        })
                    case 'busy':
                        return status(429, {
                            error: {
                                code: 'queue_full',
                                message: 'The conversation is busy; keep the draft and retry',
                            },
                        })
                }
            }
        )
        .patch(
            '/api/assistant/shared/conversations/:conversationId',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                body: Type.Object({
                    revision: Type.Integer({ minimum: 1 }),
                    title: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                    connectionId: Type.Optional(sharedId),
                    model: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                    reasoningLevel: Type.Optional(Type.Union([Type.String(), Type.Null()])),
                    projectId: Type.Optional(sharedId),
                    channelId: Type.Optional(sharedId),
                    projectIds: Type.Optional(
                        Type.Array(sharedId, { minItems: 2, maxItems: sharedAssistantMaxProjects })
                    ),
                    private: Type.Optional(Type.Boolean()),
                }),
                response: {
                    200: Type.Object({ conversation: sharedConversationSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'updateSharedAssistantConversation',
                    summary: 'Rename, re-model or re-scope a shared Assistant conversation',
                    description:
                        'Requires conversation:manage and editor access in every project of the set. A scope change only narrows the audience: it adds a requirement and never a reader. A private conversation can never become shared.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({
                user,
                params,
                body,
                status,
                apiKeyId,
                apiKeyPermissions,
                apiKeyProjectIds,
            }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                if ((body.connectionId === undefined) !== (body.model === undefined))
                    return status(400, {
                        error: {
                            code: 'invalid_selection',
                            message: 'Name connectionId and model together.',
                        },
                    })
                const actor = sharedActorOf({
                    userId: user.id,
                    apiKeyId,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const current = await store.read(actor, params.conversationId)
                if (current === null) return status(404, sharedNotFound)
                const scope =
                    body.private === true
                        ? ({ kind: 'private' } as const)
                        : body.projectIds !== undefined
                          ? { kind: 'cross_project' as const, projectIds: body.projectIds }
                          : body.projectId !== undefined && body.channelId !== undefined
                            ? {
                                  kind: 'channel' as const,
                                  projectId: body.projectId,
                                  channelId: body.channelId,
                              }
                            : body.projectId !== undefined
                              ? { kind: 'project' as const, projectId: body.projectId }
                              : undefined
                const selection =
                    body.connectionId === undefined &&
                    body.model === undefined &&
                    body.reasoningLevel === undefined
                        ? undefined
                        : {
                              connectionId: body.connectionId ?? current.connectionId,
                              model: body.model ?? current.model,
                              reasoningLevel:
                                  body.reasoningLevel === undefined
                                      ? current.reasoningLevel
                                      : body.reasoningLevel,
                          }
                const changed =
                    scope === undefined
                        ? await store.update(
                              actor,
                              params.conversationId,
                              body.revision,
                              selection === undefined
                                  ? { title: body.title ?? current.title }
                                  : { title: body.title ?? current.title, selection },
                              Date.now()
                          )
                        : await store.changeScope(
                              actor,
                              params.conversationId,
                              body.revision,
                              scope,
                              Date.now()
                          )
                if (!changed)
                    return status(
                        409,
                        sharedConflict('The conversation changed, or you cannot manage it')
                    )
                const conversation = await store.read(actor, params.conversationId)
                if (conversation === null) return status(404, sharedNotFound)
                return { conversation: presentConversation(conversation) }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .post(
            '/api/assistant/shared/conversations/:conversationId/lifecycle',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                body: Type.Object({
                    revision: Type.Integer({ minimum: 1 }),
                    state: Type.Union([Type.Literal('archived'), Type.Literal('active')]),
                }),
                response: {
                    200: Type.Object({ conversation: sharedConversationSchema }),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'setSharedAssistantConversationState',
                    summary: 'Archive or restore a shared Assistant conversation',
                    description:
                        'Archiving stops queued and running turns and pending approvals while keeping history readable, and never extends retention. Restoring makes history writable again and does not restart cancelled work.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({
                user,
                params,
                body,
                status,
                apiKeyId,
                apiKeyPermissions,
                apiKeyProjectIds,
            }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const actor = sharedActorOf({
                    userId: user.id,
                    apiKeyId,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const changed = await store.update(
                    actor,
                    params.conversationId,
                    body.revision,
                    { state: body.state },
                    Date.now()
                )
                if (!changed) {
                    const current = await store.read(actor, params.conversationId)
                    if (current === null) return status(404, sharedNotFound)
                    return status(
                        409,
                        sharedConflict('The conversation changed, or is not restorable')
                    )
                }
                const conversation = await store.read(actor, params.conversationId)
                if (conversation === null) return status(404, sharedNotFound)
                return { conversation: presentConversation(conversation) }
            }
        )
        .delete(
            '/api/assistant/shared/conversations/:conversationId',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                query: Type.Object({
                    revision: Type.Integer({ minimum: 1 }),
                    confirm: Type.String({ minLength: 1, maxLength: 100 }),
                }),
                response: {
                    200: Type.Object({ deleted: Type.Literal(true) }),
                    400: errorResponse,
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'deleteSharedAssistantConversation',
                    summary: 'Permanently delete an archived shared Assistant conversation',
                    description:
                        'Requires conversation:manage, owner access in every project of the set, and an explicit confirmation naming the conversation id. The transcript, its search text and its inbox notices are removed together.',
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
                if (query.confirm !== params.conversationId)
                    return status(400, {
                        error: {
                            code: 'confirmation_required',
                            message: 'Confirm with the conversation id',
                        },
                    })
                const actor = sharedActorOf({
                    userId: user.id,
                    apiKeyId,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const removed = await store.remove(actor, params.conversationId, {
                    conversationId: params.conversationId,
                    revision: query.revision,
                })
                if (removed) return { deleted: true as const }
                const current = await store.read(actor, params.conversationId)
                if (current === null) return status(404, sharedNotFound)
                return status(
                    409,
                    sharedConflict('Only an archived conversation its owners can read')
                )
            }
        )
        .post(
            '/api/assistant/shared/conversations/:conversationId/participants',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                response: {
                    200: Type.Object({ joined: Type.Literal(true) }),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'joinSharedAssistantConversation',
                    summary: 'Join a shared Assistant conversation',
                    description:
                        'Registers the caller for display. Joining confers no permission and is unnecessary for reading.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const joined = await store.join(
                    sharedActorOf({
                        userId: user.id,
                        apiKeyId,
                        apiKeyPermissions,
                        apiKeyProjectIds,
                    }),
                    params.conversationId,
                    Date.now()
                )
                return joined ? { joined: true as const } : status(404, sharedNotFound)
            }
        )
        .delete(
            '/api/assistant/shared/conversations/:conversationId/participants/me',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                response: {
                    200: Type.Object({ left: Type.Literal(true) }),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'leaveSharedAssistantConversation',
                    summary: 'Leave the shared Assistant conversation roster',
                    description:
                        'Removes the caller from the roster without deleting their messages and without removing their access as a project member.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, status, apiKeyId, apiKeyPermissions, apiKeyProjectIds }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const actor = sharedActorOf({
                    userId: user.id,
                    apiKeyId,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                if ((await store.read(actor, params.conversationId)) === null)
                    return status(404, sharedNotFound)
                await store.leave(actor, params.conversationId)
                return { left: true as const }
            }
        )
        .get(
            '/api/assistant/shared/conversations/:conversationId/status',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                response: {
                    200: sharedStatusSchema(),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getSharedAssistantConversationStatus',
                    summary: 'Read the live turn status of a shared conversation',
                    description:
                        'Returns the running turn, the bounded queue, the approval cards waiting for their author and the durable event cursor. A card snapshot is returned only to its author.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, status, apiKeyId }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const turnStatus = await turns.status(
                    sharedPrincipalOf({ userId: user.id, apiKeyId }),
                    params.conversationId
                )
                if (turnStatus === null) return status(404, sharedNotFound)
                return {
                    running: turnStatus.running,
                    queued: turnStatus.queued,
                    approvals: visibleCards(
                        turnStatus.approvals,
                        turnStatus.running?.authorId ?? null,
                        user.id
                    ),
                    cursor: turnStatus.cursor,
                }
            }
        )
        .post(
            '/api/assistant/shared/conversations/:conversationId/stop',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                body: Type.Object({ position: Type.Integer({ minimum: 1 }) }),
                response: {
                    200: Type.Object({ stopped: Type.Literal(true) }),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'stopSharedAssistantTurn',
                    summary: 'Stop an active answer or cancel a queued turn',
                    description:
                        'The author stops their own turn while they hold write access; a project owner in scope stops any turn. Cancelling keeps the committed message and expires the approvals of that turn.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, body, status, apiKeyId }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (!options.configured()) return status(503, sharedAssistantOff)
                if (missing) return status(503, sharedUnavailable)
                const stopped = await turns.stop(
                    sharedPrincipalOf({ userId: user.id, apiKeyId }),
                    params.conversationId,
                    body.position
                )
                return stopped
                    ? { stopped: true as const }
                    : status(404, {
                          error: {
                              code: 'not_found',
                              message: 'No turn you may stop at that position',
                          },
                      })
            }
        )
    const routeGroup3 = widenAuthenticatedElysia(routeGroup2)
        .post(
            '/api/assistant/shared/conversations/:conversationId/approvals/:callId/:decision',
            {
                auth: true,
                params: Type.Object({
                    conversationId: sharedId,
                    callId: sharedId,
                    decision: Type.Union([Type.Literal('approve'), Type.Literal('decline')]),
                }),
                body: Type.Object({ position: Type.Integer({ minimum: 1 }) }),
                response: {
                    200: Type.Object({
                        state: Type.Union([Type.Literal('allowed'), Type.Literal('declined')]),
                    }),
                    401: errorResponse,
                    403: sharedForbidden,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'decideSharedAssistantEffect',
                    summary: 'Approve or decline a parked effect of your own shared turn',
                    description:
                        'Only the turn author decides, and only a credential holding conversation:approve. The pinned target and its revision are rechecked when the effect is executed, so a stale card never runs.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, body, status, apiKeyId }) => {
                const disabled = await gate()
                if (disabled !== null) return status(403, disabled)
                if (missing) return status(503, sharedUnavailable)
                const allow = params.decision === 'approve'
                const decided = await approvals.decide(
                    sharedPrincipalOf({ userId: user.id, apiKeyId }),
                    params.conversationId,
                    body.position,
                    params.callId,
                    allow
                )
                if (decided.kind === 'decided') {
                    options.wake?.()
                    return { state: allow ? ('allowed' as const) : ('declined' as const) }
                }
                if (decided.kind === 'gone') return status(404, sharedNotFound)
                const refusal = {
                    not_author: 403,
                    no_capability: 403,
                    revoked: 403,
                    expired: 409,
                    stale: 409,
                    refused_by_author: 409,
                    gone: 404,
                }[decided.reason]
                const refusalBody = {
                    error: { code: decided.reason, message: 'Nothing was changed' },
                }
                return refusal === 403
                    ? status(403, refusalBody)
                    : refusal === 409
                      ? status(409, refusalBody)
                      : status(404, refusalBody)
            }
        )
        .get(
            '/api/assistant/shared/conversations/:conversationId/events',
            {
                auth: true,
                params: Type.Object({ conversationId: sharedId }),
                query: Type.Object({ cursor: Type.Optional(Type.Integer({ minimum: 0 })) }),
                detail: {
                    operationId: 'subscribeSharedAssistantConversation',
                    summary: 'Follow a shared conversation from a durable cursor',
                    description:
                        'Server-sent events of committed turn state. Access and the Labs switch are rechecked before every batch; access loss closes the stream and discards buffered frames.',
                    tags: ['Assistant conversations'],
                },
            },
            async ({ user, params, query, request, apiKeyId, authMethod }) => {
                // The stream answers with plain responses: a declared status body would make the
                // event stream itself look like JSON to a typed client.
                const refused = (payload: unknown, code: number) =>
                    Response.json(payload, {
                        status: code,
                        headers: { 'cache-control': 'no-store' },
                    })
                const disabled = await gate()
                if (disabled !== null) return refused(disabled, 403)
                if (missing) return refused(sharedUnavailable, 503)
                // A live stream stays a browser read, like every other event route.
                if (authMethod !== 'session') return refused(sharedSessionRequired, 403)
                const events = await turns.subscribe(
                    sharedPrincipalOf({ userId: user.id, apiKeyId }),
                    params.conversationId,
                    query.cursor ?? 0
                )
                if (events === null) return refused(sharedNotFound, 404)
                keepResponseAliveBeyondIdleTimeout(request)
                const encoder = new TextEncoder()
                const abort = new AbortController()
                let heartbeat: ReturnType<typeof setInterval> | undefined
                const stream = new ReadableStream<Uint8Array>({
                    start(controller) {
                        const write = (text: string) => {
                            try {
                                controller.enqueue(encoder.encode(text))
                            } catch {
                                abort.abort()
                            }
                        }
                        const close = () => {
                            if (abort.signal.aborted) return
                            abort.abort()
                            try {
                                controller.close()
                            } catch {
                                // The reader may already have cancelled the stream.
                            }
                        }
                        if (options.shutdownSignal?.aborted) {
                            close()
                            return
                        }
                        const onShutdown = () => close()
                        options.shutdownSignal?.addEventListener('abort', onShutdown, {
                            once: true,
                        })
                        abort.signal.addEventListener(
                            'abort',
                            () => options.shutdownSignal?.removeEventListener('abort', onShutdown),
                            { once: true }
                        )
                        const sessionStillActive = async () => {
                            if (options.isSessionActive === undefined) return true
                            return await options
                                .isSessionActive(request, user.id)
                                .catch(() => false)
                        }
                        write(': shared-assistant\n\n')
                        heartbeat = setInterval(() => {
                            void sessionStillActive().then(active => {
                                if (active) write(': heartbeat\n\n')
                                else close()
                            })
                        }, 15_000)
                        abort.signal.addEventListener('abort', () => clearInterval(heartbeat), {
                            once: true,
                        })
                        void (async () => {
                            try {
                                for await (const batch of events(abort.signal)) {
                                    if (abort.signal.aborted) return
                                    if (!(await sessionStillActive())) return
                                    for (const event of batch)
                                        write(`event: turn\ndata: ${JSON.stringify(event)}\n\n`)
                                }
                            } catch {
                                // A closed stream is the normal end of a read.
                            } finally {
                                close()
                            }
                        })()
                    },
                    cancel() {
                        abort.abort()
                    },
                })
                return new Response(stream, {
                    headers: {
                        'cache-control': 'no-cache, no-store',
                        connection: 'keep-alive',
                        'content-type': 'text/event-stream; charset=utf-8',
                        'x-accel-buffering': 'no',
                    },
                })
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] &
            (typeof routeGroup2)['~Routes'] &
            (typeof routeGroup3)['~Routes']
    >(routeGroup3)
}

/** A card's pinned arguments are readable only by the author who must decide it. */
function visibleCards(
    cards: readonly {
        readonly position: number
        readonly callId: string
        readonly tool: string
        readonly snapshot: string
        readonly expiresAt: number
        readonly keyAuthored: boolean
    }[],
    authorId: string | null,
    viewerId: string
) {
    const mine = authorId !== null && authorId === viewerId
    return cards.map(card => ({
        position: card.position,
        callId: card.callId,
        tool: card.tool,
        expiresAt: card.expiresAt,
        keyAuthored: card.keyAuthored,
        snapshot: mine ? card.snapshot : null,
    }))
}
