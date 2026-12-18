import type { PostComment } from '@postdot/core'
import { postCommentBodyLimit } from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { errorResponse } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/**
 * Comment threads on a post, for signed-in members.
 *
 * Reading needs membership (the store answers not-found to non-members);
 * writing needs the editor role, like every other project mutation. Mentions
 * name project members holding the editor or owner role: the route keeps
 * only those ids (and drops a self-mention), because the notification
 * projections only ever reach editors. External reviewers comment through
 * the review-link page instead (modules/review), never through these routes.
 */

const postCommentParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
})

const postCommentItemParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
    commentId: Type.String({ minLength: 1 }),
})

const postCommentSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
    publicationId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    authorName: Type.String(),
    authorUserId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    authorKind: Type.Enum(['member', 'external']),
    body: Type.String(),
    mentionUserIds: Type.Array(Type.String({ minLength: 1 })),
    resolvedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

const commentBody = Type.String({ minLength: 1, maxLength: postCommentBodyLimit })
const mentionBody = Type.Optional(
    Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 20 })
)

function toCommentResponse(comment: PostComment) {
    return {
        id: comment.id,
        projectId: comment.projectId,
        postId: comment.postId,
        publicationId: comment.publicationId,
        authorName: comment.authorName,
        authorUserId: comment.authorUserId,
        authorKind: comment.reviewLinkId === null ? ('member' as const) : ('external' as const),
        body: comment.body,
        mentionUserIds: [...comment.mentionUserIds],
        resolvedAt: comment.resolvedAt,
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
    }
}

export function registerPostCommentRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore
) {
    async function editorMentionIds(
        projectId: string,
        mentionUserIds: readonly string[] | undefined,
        selfUserId: string
    ): Promise<string[]> {
        if (mentionUserIds === undefined || mentionUserIds.length === 0) return []
        const memberships = await access.listProjectMemberships(projectId)
        const editors = new Set(
            memberships
                .filter(membership => membership.role === 'owner' || membership.role === 'editor')
                .map(membership => membership.userId)
        )
        return [...new Set(mentionUserIds)].filter(
            userId => userId !== selfUserId && editors.has(userId)
        )
    }

    return app
        .get(
            '/api/projects/:projectId/posts/:postId/comments',
            {
                auth: true,
                params: postCommentParams,
                query: Type.Object({
                    publicationId: Type.Optional(Type.String({ minLength: 1 })),
                }),
                response: {
                    200: Type.Object({ comments: Type.Array(postCommentSchema) }),
                    401: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listPostComments',
                    summary: 'List the comment thread on a post',
                    tags: ['Posts'],
                },
            },
            async ({ params, query, status, user }) => {
                const comments = await manualStore.listPostComments({
                    projectId: params.projectId,
                    postId: params.postId,
                    subjectId: user.id,
                })
                if (comments === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Post not found' },
                    })
                }
                const visible =
                    query.publicationId === undefined
                        ? comments
                        : comments.filter(comment => comment.publicationId === query.publicationId)
                return { comments: visible.map(toCommentResponse) }
            }
        )
        .post(
            '/api/projects/:projectId/posts/:postId/comments',
            {
                auth: true,
                params: postCommentParams,
                body: Type.Object({
                    body: commentBody,
                    publicationId: Type.Optional(
                        Type.Union([Type.String({ minLength: 1 }), Type.Null()])
                    ),
                    mentionUserIds: mentionBody,
                }),
                response: {
                    201: Type.Object({ comment: postCommentSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createPostComment',
                    summary: 'Add a comment to a post thread',
                    tags: ['Posts'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const result = await manualStore.createPostComment({
                    projectId: params.projectId,
                    postId: params.postId,
                    publicationId: body.publicationId ?? null,
                    author: { kind: 'member', subjectId: user.id },
                    body: body.body,
                    mentionUserIds: await editorMentionIds(
                        params.projectId,
                        body.mentionUserIds,
                        user.id
                    ),
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Post not found' },
                    })
                }
                if (result.kind === 'invalid_publication') {
                    return status(422, {
                        error: {
                            code: 'invalid_publication',
                            message: 'That channel version does not belong to this post',
                        },
                    })
                }
                if (result.kind !== 'written') {
                    return status(403, forbiddenProjectMutation())
                }
                return status(201, { comment: toCommentResponse(result.comment) })
            }
        )
        .patch(
            '/api/projects/:projectId/posts/:postId/comments/:commentId',
            {
                auth: true,
                params: postCommentItemParams,
                body: Type.Object({
                    body: commentBody,
                    mentionUserIds: mentionBody,
                }),
                response: {
                    200: Type.Object({ comment: postCommentSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'updatePostComment',
                    summary: 'Edit your own comment on a post',
                    tags: ['Posts'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const result = await manualStore.updatePostComment({
                    projectId: params.projectId,
                    commentId: params.commentId,
                    author: { kind: 'member', subjectId: user.id },
                    body: body.body,
                    mentionUserIds: await editorMentionIds(
                        params.projectId,
                        body.mentionUserIds,
                        user.id
                    ),
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Comment not found' },
                    })
                }
                if (result.kind !== 'written') {
                    return status(403, forbiddenProjectMutation())
                }
                return { comment: toCommentResponse(result.comment) }
            }
        )
        .delete(
            '/api/projects/:projectId/posts/:postId/comments/:commentId',
            {
                auth: true,
                params: postCommentItemParams,
                response: {
                    200: Type.Object({ comment: postCommentSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'deletePostComment',
                    summary: 'Delete your own comment on a post',
                    tags: ['Posts'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const result = await manualStore.deletePostComment({
                    projectId: params.projectId,
                    commentId: params.commentId,
                    author: { kind: 'member', subjectId: user.id },
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Comment not found' },
                    })
                }
                if (result.kind !== 'deleted') {
                    return status(403, forbiddenProjectMutation())
                }
                return { comment: toCommentResponse(result.comment) }
            }
        )
        .post(
            '/api/projects/:projectId/posts/:postId/comments/:commentId/resolution',
            {
                auth: true,
                params: postCommentItemParams,
                body: Type.Object({ resolved: Type.Boolean() }),
                response: {
                    200: Type.Object({ comment: postCommentSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'setPostCommentResolved',
                    summary: 'Resolve or reopen a comment on a post',
                    tags: ['Posts'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const result = await manualStore.setPostCommentResolved({
                    projectId: params.projectId,
                    commentId: params.commentId,
                    author: { kind: 'member', subjectId: user.id },
                    resolved: body.resolved,
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Comment not found' },
                    })
                }
                if (result.kind !== 'written') {
                    return status(403, forbiddenProjectMutation())
                }
                return { comment: toCommentResponse(result.comment) }
            }
        )
}
