import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { errorResponse, publicationParams, publicationReviewLinkSchema } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/**
 * Share a pending approval request with a reviewer who has no account.
 *
 * An editor names the reviewer, chooses how long the link lives, and hands over
 * the path this returns. Nothing about the post is readable without the token,
 * and the link dies on its own when the request is decided, revoked, or the post
 * changes.
 */

const reviewLinkParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    publicationId: Type.String({ minLength: 1 }),
    reviewLinkId: Type.String({ minLength: 1 }),
})

const createReviewLinkBody = Type.Object({
    requestId: Type.String({ minLength: 1, maxLength: 255 }),
    reviewerName: Type.String({ minLength: 1, maxLength: 120 }),
    reviewerEmail: Type.Optional(Type.Union([Type.String({ maxLength: 320 }), Type.Null()])),
    expiresInDays: Type.Union([Type.Literal(1), Type.Literal(7), Type.Literal(30)]),
})

const createdReviewLinkSchema = Type.Object({
    link: publicationReviewLinkSchema,
    /** Shown once: the reviewer's copy of it, and nothing about it, comes back. */
    token: Type.String({ minLength: 43, maxLength: 43 }),
    path: Type.String({ minLength: 1 }),
})

const reviewLinkListSchema = Type.Object({
    links: Type.Array(publicationReviewLinkSchema),
})

export function registerPublicationReviewLinkRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore
) {
    return app
        .get(
            '/api/projects/:projectId/publications/:publicationId/review-links',
            {
                auth: true,
                params: publicationParams,
                response: {
                    200: reviewLinkListSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listPublicationReviewLinks',
                    summary: 'List the review links shared for a publication',
                    tags: ['Publications'],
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
                const links = await manualStore.listPublicationReviewLinks(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                if (links === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                return { links: links.map(link => toReviewLinkResponse(link, Date.now())) }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/review-links',
            {
                auth: true,
                body: createReviewLinkBody,
                params: publicationParams,
                response: {
                    201: createdReviewLinkSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createPublicationReviewLink',
                    summary: 'Share a pending approval request with a reviewer outside the project',
                    tags: ['Publications'],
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
                const created = await manualStore.createPublicationReviewLink({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    requestId: body.requestId,
                    subjectId: user.id,
                    reviewerName: body.reviewerName,
                    reviewerEmail: body.reviewerEmail ?? null,
                    expiresInDays: body.expiresInDays,
                })
                if (created === null) {
                    return status(409, {
                        error: {
                            code: 'no_pending_approval_request',
                            message: 'This publication has no pending approval request to share',
                        },
                    })
                }
                return status(201, {
                    link: toReviewLinkResponse(created.link, Date.now()),
                    token: created.token,
                    path: `/review/${created.token}`,
                })
            }
        )
        .delete(
            '/api/projects/:projectId/publications/:publicationId/review-links/:reviewLinkId',
            {
                auth: true,
                params: reviewLinkParams,
                response: {
                    200: Type.Object({ link: publicationReviewLinkSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'revokePublicationReviewLink',
                    summary: 'Revoke a review link so it stops opening the post',
                    tags: ['Publications'],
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
                const link = await manualStore.revokePublicationReviewLink({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    reviewLinkId: params.reviewLinkId,
                    subjectId: user.id,
                })
                if (link === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Review link not found' },
                    })
                }
                return { link: toReviewLinkResponse(link, Date.now()) }
            }
        )
}

function toReviewLinkResponse(
    link: {
        readonly id: string
        readonly projectId: string
        readonly publicationId: string
        readonly requestId: string
        readonly reviewerName: string
        readonly reviewerEmail: string | null
        readonly expiresAt: number
        readonly draftRevision: number
        readonly revokedAt: number | null
        readonly decidedAt: number | null
        readonly decision: 'approved' | 'changes_requested' | null
        readonly comment: string | null
        readonly createdAt: number
    },
    now: number
) {
    const state =
        link.revokedAt !== null
            ? ('revoked' as const)
            : link.decision !== null
              ? ('decided' as const)
              : link.expiresAt <= now
                ? ('expired' as const)
                : ('active' as const)
    return {
        id: link.id,
        projectId: link.projectId,
        publicationId: link.publicationId,
        requestId: link.requestId,
        reviewerName: link.reviewerName,
        reviewerEmail: link.reviewerEmail,
        expiresAt: link.expiresAt,
        draftRevision: link.draftRevision,
        state,
        decision: link.decision,
        comment: link.comment,
        decidedAt: link.decidedAt,
        revokedAt: link.revokedAt,
        createdAt: link.createdAt,
    }
}
