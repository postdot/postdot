import { randomUUID } from 'node:crypto'

import { createPostPendingQuoteStore, type AccessStore, type DatabaseHandle } from '@postdot/db'
import { Type } from 'typebox'

import type { PostdotAuthenticationMethod } from '../../plugins/auth'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { errorResponse } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

const postParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
})

const pendingQuoteSchema = Type.Object({
    id: Type.String(),
    label: Type.String({
        description: 'What the text said about the quote, such as who posts it.',
    }),
    text: Type.String(),
    createdAt: Type.Integer(),
})

const pendingQuotesResponse = Type.Object({ pendingQuotes: Type.Array(pendingQuoteSchema) })

/**
 * Quotes a split took out of a post: text meant for another account, which quotes the post once
 * it is published. They wait on the post, never published by Postdot, until the person removes
 * them after posting.
 */
export function registerPostPendingQuoteRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: {
        readonly database: DatabaseHandle
        readonly manualStore: ManualStore
        readonly access: AccessStore
        readonly now?: () => number
    }
) {
    const store = createPostPendingQuoteStore(options.database)
    const notFound = { error: { code: 'not_found', message: 'Post not found' } } as const
    const canEdit = (projectId: string, userId: string, authMethod: PostdotAuthenticationMethod) =>
        canAccessProjectRole({
            access: options.access,
            authMethod,
            minimumRole: 'editor',
            projectId,
            userId,
        })
    const visible = async (projectId: string, postId: string, userId: string) =>
        (await options.manualStore.getPost(projectId, postId, userId)) !== null
    return app
        .get(
            '/api/projects/:projectId/posts/:postId/pending-quotes',
            {
                auth: true,
                params: postParams,
                response: {
                    200: pendingQuotesResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listPostPendingQuotes',
                    summary: 'List quotes waiting for the post to be published',
                    tags: ['Posts'],
                },
            },
            async ({ params, user, status }) =>
                (await visible(params.projectId, params.postId, user.id))
                    ? { pendingQuotes: await store.list(params.projectId, params.postId) }
                    : status(404, notFound)
        )
        .post(
            '/api/projects/:projectId/posts/:postId/pending-quotes',
            {
                auth: true,
                params: postParams,
                body: Type.Object({
                    label: Type.String({ maxLength: 500 }),
                    text: Type.String({ minLength: 1, maxLength: 10_000, pattern: '\\S' }),
                }),
                response: {
                    200: pendingQuotesResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'addPostPendingQuote',
                    summary: 'Keep a quote on the post until it can be posted',
                    description:
                        'Text meant for another account that quotes this post once it is published. Postdot never publishes it; the same text is kept once.',
                    tags: ['Posts'],
                },
            },
            async ({ params, body, user, authMethod, status }) => {
                if (!(await canEdit(params.projectId, user.id, authMethod)))
                    return status(403, forbiddenProjectMutation())
                if (!(await visible(params.projectId, params.postId, user.id)))
                    return status(404, notFound)
                const added = await store.add(
                    params.projectId,
                    params.postId,
                    {
                        id: randomUUID(),
                        label: body.label.trim(),
                        text: body.text.trim(),
                        createdAt: options.now?.() ?? Date.now(),
                    },
                    user.id
                )
                if (added === null)
                    return status(409, {
                        error: {
                            code: 'pending_quote_limit',
                            message: 'This post already keeps as many quotes as it can',
                        },
                    })
                return { pendingQuotes: await store.list(params.projectId, params.postId) }
            }
        )
        .delete(
            '/api/projects/:projectId/posts/:postId/pending-quotes/:quoteId',
            {
                auth: true,
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    postId: Type.String({ minLength: 1 }),
                    quoteId: Type.String({ minLength: 1 }),
                }),
                response: {
                    200: pendingQuotesResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'removePostPendingQuote',
                    summary: 'Remove a quote once it is posted or no longer wanted',
                    tags: ['Posts'],
                },
            },
            async ({ params, user, authMethod, status }) => {
                if (!(await canEdit(params.projectId, user.id, authMethod)))
                    return status(403, forbiddenProjectMutation())
                if (!(await visible(params.projectId, params.postId, user.id)))
                    return status(404, notFound)
                await store.remove(
                    params.projectId,
                    params.postId,
                    params.quoteId,
                    user.id,
                    options.now?.() ?? Date.now()
                )
                return { pendingQuotes: await store.list(params.projectId, params.postId) }
            }
        )
}
