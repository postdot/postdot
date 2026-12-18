import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { buildCallbackUrl } from '../../providers/setup/public-url'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { errorResponse, publicationParams, publicationReviewLinkSchema } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/**
 * Share a post with a reviewer who has no account.
 *
 * Any member who may edit the post names the reviewer, chooses how long the
 * link lives, and hands over the path this returns, on any unpublished post,
 * with or without a pending approval request behind it. Nothing about the post
 * is readable without the token, and the link dies on its own when it is
 * revoked, decided, or the post changes or goes out. A client decision only
 * records feedback on the post; it never decides a team approval request.
 */

const reviewLinkParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    publicationId: Type.String({ minLength: 1 }),
    reviewLinkId: Type.String({ minLength: 1 }),
})

const createReviewLinkBody = Type.Object({
    requestId: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 255 }), Type.Null()])
    ),
    reviewerName: Type.String({ minLength: 1, maxLength: 120 }),
    reviewerEmail: Type.Optional(Type.Union([Type.String({ maxLength: 320 }), Type.Null()])),
    expiresInDays: Type.Union([Type.Literal(1), Type.Literal(7), Type.Literal(30)]),
})

const createdReviewLinkSchema = Type.Object({
    link: publicationReviewLinkSchema,
    /** Shown once: the reviewer's copy of it, and nothing about it, comes back. */
    token: Type.String({ minLength: 43, maxLength: 43 }),
    path: Type.String({ minLength: 1 }),
    /** The address the reviewer opens: this instance's public origin, not the caller's. */
    url: Type.String({ minLength: 1 }),
})

/**
 * The address to hand a reviewer.
 *
 * It comes from the installation's configured public address, the same one the
 * notification emails link to, so a Studio opened on a LAN address or behind a
 * proxy still mails out the address the reviewer can reach. Without a
 * configured address the path alone is returned rather than guessing from the
 * request host, which is exactly what that guess gets wrong behind a proxy.
 */
export function reviewLinkAddress(path: string, publicOrigin: string | undefined): string {
    const base = publicOrigin?.trim() ?? ''
    if (base === '') return path
    return buildCallbackUrl(base, path)
}

const reviewLinkListSchema = Type.Object({
    links: Type.Array(publicationReviewLinkSchema),
})

export function registerPublicationReviewLinkRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    options: { readonly publicOrigin?: string } = {}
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
                    summary: 'Share an unpublished post with a reviewer outside the project',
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
                    requestId: body.requestId ?? null,
                    subjectId: user.id,
                    reviewerName: body.reviewerName,
                    reviewerEmail: body.reviewerEmail ?? null,
                    expiresInDays: body.expiresInDays,
                })
                if (created === null) {
                    return status(409, {
                        error: {
                            code: 'publication_not_reviewable',
                            message:
                                'This publication is not open for review, or the approval request is no longer waiting',
                        },
                    })
                }
                const path = `/review/${created.token}`
                return status(201, {
                    link: toReviewLinkResponse(created.link, Date.now()),
                    token: created.token,
                    path,
                    url: reviewLinkAddress(path, options.publicOrigin),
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
        readonly requestId: string | null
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
