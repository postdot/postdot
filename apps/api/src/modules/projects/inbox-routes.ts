import { createProjectInboxStore, type DatabaseHandle, type ProjectInboxStore } from '@postdot/db'
import { Type, type Static } from 'typebox'

import { errorResponse, projectParams } from './models'
import type { PublicationRepliesService } from './publication-replies-service'
import type { AuthenticatedElysia } from './types'

const nullableText = Type.Union([Type.String(), Type.Null()])

export const projectInboxCommentSchema = Type.Object({
    id: Type.String(),
    publicationId: Type.String(),
    channelId: Type.String(),
    channelName: Type.String(),
    provider: Type.String(),
    /**
     * A platform display name when it exposes one separately from the author
     * label. Comment snapshots keep one author label, so this stays null until a
     * reader captures a name, and the interface falls back to `authorHandle`.
     */
    authorName: nullableText,
    authorHandle: nullableText,
    body: Type.String(),
    publishedAt: Type.Integer({ minimum: 0 }),
    replied: Type.Boolean(),
    replyCount: Type.Integer({ minimum: 0 }),
    parentPublicationSnippet: Type.String(),
    canReply: Type.Boolean(),
})

export const projectInboxResponseSchema = Type.Object({
    comments: Type.Array(projectInboxCommentSchema),
    /** Comments matching the channel and search filters, before the reply filter. */
    total: Type.Integer({ minimum: 0 }),
    unrepliedCount: Type.Integer({ minimum: 0 }),
    /** The offset of the next page, or null at the end of the inbox. */
    nextOffset: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
})

export const projectInboxQuery = Type.Object({
    channelId: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
    status: Type.Optional(
        Type.Union([Type.Literal('all'), Type.Literal('unreplied'), Type.Literal('replied')])
    ),
    q: Type.Optional(Type.String({ maxLength: 200 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, default: 50 })),
    offset: Type.Optional(
        Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0 })
    ),
})

export type ProjectInboxResponse = Static<typeof projectInboxResponseSchema>

export function registerProjectInboxRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: {
        database: DatabaseHandle
        inbox?: ProjectInboxStore
        replies: PublicationRepliesService
    }
) {
    const inbox = options.inbox ?? createProjectInboxStore(options.database)
    return app.get(
        '/api/projects/:projectId/inbox',
        {
            auth: true,
            params: projectParams,
            query: projectInboxQuery,
            response: {
                200: projectInboxResponseSchema,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                422: errorResponse,
            },
            detail: {
                operationId: 'listProjectInboxComments',
                summary: 'List project comments across published publications, newest first',
                tags: ['Publications'],
            },
        },
        async ({ params, query, user, status }) => {
            const page = await inbox.list({
                projectId: params.projectId,
                subjectId: user.id,
                channelId: query.channelId,
                status: query.status,
                query: query.q,
                limit: query.limit,
                offset: query.offset,
            })
            if (page === null)
                return status(404, { error: { code: 'not_found', message: 'Project not found' } })
            const allowReplies = await options.replies.publicationsAllowingReplies(
                params.projectId,
                user.id,
                page.comments
            )
            return {
                comments: page.comments.map(comment => ({
                    id: comment.id,
                    publicationId: comment.publicationId,
                    channelId: comment.channelId,
                    channelName: comment.channelName,
                    provider: comment.provider,
                    authorName: null,
                    authorHandle: comment.authorHandle,
                    body: comment.body,
                    publishedAt: comment.publishedAt,
                    replied: comment.replied,
                    replyCount: comment.replyCount,
                    parentPublicationSnippet: comment.parentPublicationSnippet,
                    canReply: comment.providerCanReply && allowReplies.has(comment.publicationId),
                })),
                total: page.total,
                unrepliedCount: page.unrepliedCount,
                nextOffset: page.nextOffset,
            }
        }
    )
}
