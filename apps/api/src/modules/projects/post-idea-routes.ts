import { sourceContentSchema } from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { errorResponse, postSchema } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/**
 * Post assignment and ideas (destination-less posts).
 *
 * Assigning needs the editor role; the assignee must be a project member,
 * which the store answers as invalid_assignee. Ideas list for any member;
 * capturing one needs the editor role. An idea becomes a post by adding
 * destinations in the composer, never through these routes.
 */

const projectParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
})

const postParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
})

const ideaSchema = Type.Object({
    post: postSchema,
    tagIds: Type.Array(Type.String({ minLength: 1 })),
})

export function registerPostIdeaRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore
) {
    return app
        .put(
            '/api/projects/:projectId/posts/:postId/assignee',
            {
                auth: true,
                params: postParams,
                body: Type.Object({
                    assigneeUserId: Type.Union([
                        Type.String({ minLength: 1, maxLength: 100 }),
                        Type.Null(),
                    ]),
                }),
                response: {
                    200: Type.Object({ post: postSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'setPostAssignee',
                    summary: 'Assign a post to a project member, or unassign it with null',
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
                )
                    return status(403, forbiddenProjectMutation())
                const result = await manualStore.setPostAssignee({
                    projectId: params.projectId,
                    postId: params.postId,
                    subjectId: user.id,
                    assigneeUserId: body.assigneeUserId,
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Post not found' },
                    })
                }
                if (result.kind === 'invalid_assignee') {
                    return status(422, {
                        error: {
                            code: 'invalid_assignee',
                            message: 'Assignee must be a member of this project',
                        },
                    })
                }
                return { post: result.post }
            }
        )
        .post(
            '/api/projects/:projectId/ideas',
            {
                auth: true,
                params: projectParams,
                body: Type.Object({
                    title: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
                    sourceContent: sourceContentSchema,
                    tagIds: Type.Optional(
                        Type.Array(Type.String({ minLength: 1 }), { maxItems: 20 })
                    ),
                    clientRequestId: Type.Optional(Type.String({ minLength: 8, maxLength: 128 })),
                }),
                response: {
                    201: ideaSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createIdea',
                    summary: 'Capture an idea: a post with no channels and no date',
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
                )
                    return status(403, forbiddenProjectMutation())
                const idea = await manualStore.createIdea({
                    projectId: params.projectId,
                    subjectId: user.id,
                    title: body.title,
                    sourceContent: body.sourceContent,
                    tagIds: body.tagIds,
                    clientRequestId: body.clientRequestId,
                })
                if (idea === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return status(201, { post: idea.post, tagIds: [...idea.tagIds] })
            }
        )
        .get(
            '/api/projects/:projectId/ideas',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: Type.Object({ ideas: Type.Array(ideaSchema) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listIdeas',
                    summary: 'List destination-less posts (ideas) in the project',
                    tags: ['Posts'],
                },
            },
            async ({ params, status, user }) => {
                const ideas = await manualStore.listIdeas({
                    projectId: params.projectId,
                    subjectId: user.id,
                })
                if (ideas === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return {
                    ideas: ideas.map(idea => ({
                        post: idea.post,
                        tagIds: [...idea.tagIds],
                    })),
                }
            }
        )
}
