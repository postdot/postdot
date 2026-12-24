import { assistantBlockSchema } from '@postdot/core'
import type { SharedAssistantActor, SharedAssistantPrincipal } from '@postdot/db'
import { Type, type Static } from 'typebox'

import {
    capabilitiesForPermissions,
    type PostdotApiKeyPermissions,
} from '../projects/api-key-permissions'

/** Shared Assistant conversation schemas, reused by every route of the contract. */
export const sharedId = Type.String({ minLength: 1, maxLength: 100 })
export const nullableText = Type.Union([Type.String(), Type.Null()])

export const sharedScopeSchema = Type.Union([
    Type.Object({ kind: Type.Literal('project'), projectId: Type.String() }),
    Type.Object({
        kind: Type.Literal('channel'),
        projectId: Type.String(),
        channelId: Type.String(),
    }),
    Type.Object({
        kind: Type.Literal('cross_project'),
        projectIds: Type.Array(Type.String(), { maxItems: 50 }),
    }),
    Type.Object({ kind: Type.Literal('private') }),
])

export const sharedPermissionsSchema = Type.Object({
    write: Type.Boolean(),
    approve: Type.Boolean(),
    manage: Type.Boolean(),
    restore: Type.Boolean(),
    delete: Type.Boolean(),
})

export const sharedConversationSchema = Type.Object({
    id: Type.String(),
    title: Type.String(),
    createdByName: Type.String(),
    connectionId: Type.String(),
    model: Type.String(),
    reasoningLevel: nullableText,
    revision: Type.Integer({ minimum: 1 }),
    state: Type.Union([Type.Literal('active'), Type.Literal('archived')]),
    scope: sharedScopeSchema,
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
    lastActivityAt: Type.Integer(),
    archivedAt: Type.Union([Type.Integer(), Type.Null()]),
    permissions: sharedPermissionsSchema,
})

export const sharedListedConversationSchema = Type.Object({
    id: Type.String(),
    title: Type.String(),
    createdByName: Type.String(),
    model: Type.String(),
    revision: Type.Integer({ minimum: 1 }),
    state: Type.Union([Type.Literal('active'), Type.Literal('archived')]),
    scope: sharedScopeSchema,
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
    lastActivityAt: Type.Integer(),
    archivedAt: Type.Union([Type.Integer(), Type.Null()]),
    joined: Type.Boolean(),
})

export const sharedMessageSchema = Type.Object({
    position: Type.Integer({ minimum: 1 }),
    // The rich blocks the answer's display tools showed, when any did. The
    // text stays the fallback for every client that does not render them.
    blocks: Type.Optional(Type.Array(assistantBlockSchema, { maxItems: 10 })),
    id: Type.String(),
    role: Type.Union([Type.Literal('user'), Type.Literal('assistant')]),
    content: Type.String(),
    createdAt: Type.Integer(),
    author: Type.Union([Type.Object({ userId: nullableText, name: Type.String() }), Type.Null()]),
    replyToMessageId: nullableText,
    incomplete: Type.Boolean(),
    needsReview: Type.Boolean(),
})

const statusAuthor = Type.Object({
    position: Type.Integer({ minimum: 1 }),
    authorId: nullableText,
    authorName: Type.String(),
})

/**
 * The live turn status. It is a factory, not a shared instance: Elysia resolves a response
 * schema through its own conditional type, and a shared instance loses the literal identity a
 * handler's return value must match.
 */
export const sharedStatusSchema = () =>
    Type.Object({
        running: Type.Union([statusAuthor, Type.Null()]),
        queued: Type.Array(statusAuthor),
        approvals: Type.Array(
            Type.Object({
                position: Type.Integer({ minimum: 1 }),
                callId: Type.String(),
                tool: Type.String(),
                expiresAt: Type.Integer(),
                keyAuthored: Type.Boolean(),
                /** The pinned card arguments, present only for the author who must decide it. */
                snapshot: nullableText,
            })
        ),
        cursor: Type.Integer({ minimum: 0 }),
    })

export const sharedSearchHitSchema = Type.Object({
    id: Type.String(),
    title: Type.String(),
    scope: sharedScopeSchema,
    messageId: nullableText,
    position: Type.Union([Type.Integer(), Type.Null()]),
    snippet: nullableText,
})

export const sharedNoticeSchema = Type.Object({
    conversationId: Type.String(),
    conversationTitle: Type.String(),
    messageId: Type.String(),
    position: Type.Integer({ minimum: 1 }),
    createdAt: Type.Integer(),
    readAt: Type.Union([Type.Integer(), Type.Null()]),
})

export const sharedModelConnectionSchema = Type.Object({
    id: Type.String(),
    label: Type.String(),
    models: Type.Array(Type.Object({ id: Type.String(), name: Type.Optional(Type.String()) })),
})
export type SharedModelConnection = Static<typeof sharedModelConnectionSchema>

export const sharedPersonSchema = Type.Object({ id: Type.String(), name: Type.String() })

/** A 403 is either a capability refusal or the standard Labs-disabled answer. */
export const sharedForbidden = Type.Object({
    error: Type.Object({
        code: Type.String(),
        message: Type.String(),
        featureId: Type.Optional(Type.String()),
    }),
})

export const sharedNotFound = {
    error: { code: 'not_found', message: 'Conversation not found' },
}
export const sharedUnavailable = {
    error: { code: 'unavailable', message: 'Shared Assistant conversations are unavailable' },
}
export const sharedAssistantOff = {
    error: { code: 'unavailable', message: 'The Assistant is not available' },
}
/** A live stream is a browser read: the same rule as every other event route in the app. */
export const sharedSessionRequired = {
    error: { code: 'session_required', message: 'Live updates are available in Studio only' },
}
export const sharedConflict = (message: string) => ({
    error: { code: 'conflict', message },
})

/**
 * The caller as the shared stores see them: a session holds every capability, and a user API
 * key holds only the actions it names, intersected with its project ceiling.
 */
export function sharedActorOf(identity: {
    readonly userId: string
    readonly apiKeyId?: string | undefined
    readonly apiKeyPermissions?: PostdotApiKeyPermissions | undefined
    readonly apiKeyProjectIds?: readonly string[] | null | undefined
}): SharedAssistantActor {
    if (identity.apiKeyId === undefined) return { userId: identity.userId }
    const capabilities = capabilitiesForPermissions(identity.apiKeyPermissions ?? null)
    return {
        userId: identity.userId,
        key: {
            projectIds: identity.apiKeyProjectIds ?? null,
            actionAccess: capabilities === 'all' ? 'all' : capabilities,
        },
    }
}

/**
 * The key's project ceiling, checked against the decoded path parameter. The authenticated
 * request already refuses a project outside the ceiling, so this keeps the project-qualified
 * routes explicit about their own boundary instead of relying on how the path was read.
 */
export function sharedProjectRefusal(
    projectId: string,
    apiKeyProjectIds: readonly string[] | null | undefined
): { error: { code: string; message: string } } | undefined {
    if (apiKeyProjectIds === null || apiKeyProjectIds === undefined) return undefined
    if (apiKeyProjectIds.includes(projectId)) return undefined
    return {
        error: {
            code: 'insufficient_api_key_permissions',
            message: 'This API key is not allowed to perform this action',
        },
    }
}

/** A conversation as the contract prints it: arrays are plain and nothing internal leaks. */
export function presentConversation<
    T extends {
        readonly scope:
            | { readonly kind: 'project'; readonly projectId: string }
            | { readonly kind: 'channel'; readonly projectId: string; readonly channelId: string }
            | { readonly kind: 'cross_project'; readonly projectIds: readonly string[] }
            | { readonly kind: 'private' }
    },
>(conversation: T) {
    const scope =
        conversation.scope.kind === 'cross_project'
            ? { kind: 'cross_project' as const, projectIds: [...conversation.scope.projectIds] }
            : conversation.scope.kind === 'channel'
              ? {
                    kind: 'channel' as const,
                    projectId: conversation.scope.projectId,
                    channelId: conversation.scope.channelId,
                }
              : conversation.scope.kind === 'project'
                ? { kind: 'project' as const, projectId: conversation.scope.projectId }
                : { kind: 'private' as const }
    return { ...conversation, scope }
}

/** A search hit prints the same plain scope, so a client never sees a readonly array type. */
export function presentSearchHit<
    T extends { readonly scope: Parameters<typeof presentConversation>[0]['scope'] },
>(hit: T) {
    return { ...hit, scope: presentConversation({ scope: hit.scope }).scope }
}

/** The credential reference a shared turn stores as restricted audit provenance. */
export function sharedPrincipalOf(identity: {
    readonly userId: string
    readonly apiKeyId?: string | undefined
}): SharedAssistantPrincipal {
    return {
        userId: identity.userId,
        ...(identity.apiKeyId === undefined ? {} : { credentialId: identity.apiKeyId }),
    }
}
