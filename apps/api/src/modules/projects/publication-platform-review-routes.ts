import { publishedLinkDecision } from '@postdot/core'
import {
    createPublicationPlatformReviewStore,
    type AccessStore,
    type DatabaseHandle,
} from '@postdot/db'
import { Type } from 'typebox'

import { apiKeyHasCapability, type PostdotApiKeyCapability } from './api-key-permissions'
import { errorResponse, invalidPublishedLink, publicationParams } from './models'
import type { PublicationRemotePinService } from './publication-remote-pin-service'
import type { AuthenticatedElysia, ManualStore } from './types'

const path = '/api/projects/:projectId/publications/:publicationId/platform-review'
const actions = Type.Union([
    Type.Literal('edit'),
    Type.Literal('pin'),
    Type.Literal('like'),
    Type.Literal('repost'),
    Type.Literal('remove'),
    Type.Literal('comment'),
    Type.Literal('reply'),
    Type.Literal('quote'),
])
// Reviewing an outcome records the effect of the action itself, so an API key also needs
// the dedicated capability that action requires beyond publication:dispatch.
const dedicatedCapabilities: Partial<Record<string, PostdotApiKeyCapability>> = {
    remove: 'publication:remove_remote',
}
const errors = { 400: errorResponse, 401: errorResponse, 403: errorResponse, 409: errorResponse }
const forbidden = {
    error: {
        code: 'forbidden',
        message: 'You do not have permission to review this platform action',
    },
}

export function registerPublicationPlatformReviewRoutes<
    const Routes extends Record<string, unknown>,
>(
    app: AuthenticatedElysia<Routes>,
    database: DatabaseHandle,
    access: AccessStore,
    manual: ManualStore,
    pin: PublicationRemotePinService
) {
    const store = createPublicationPlatformReviewStore(database)
    return app
        .get(
            path,
            {
                auth: true,
                params: publicationParams,
                detail: {
                    operationId: 'listUncertainPublicationPlatformActions',
                    summary: 'List platform actions awaiting review',
                    tags: ['Publications'],
                },
                response: {
                    200: Type.Object({
                        actions: Type.Array(
                            Type.Object({
                                action: actions,
                                id: Type.String(),
                                text: Type.Union([Type.String(), Type.Null()]),
                                requestedActive: Type.Union([Type.Boolean(), Type.Null()]),
                            })
                        ),
                    }),
                    ...errors,
                },
            },
            async ({ params, user, status }) => {
                if (!(await access.getProjectMembership(params.projectId, user.id)))
                    return status(403, forbidden)
                return { actions: await store.list(params.projectId, params.publicationId) }
            }
        )
        .post(
            path,
            {
                auth: true,
                params: publicationParams,
                body: Type.Object(
                    {
                        action: actions,
                        attemptId: Type.String({ minLength: 1, maxLength: 128 }),
                        observed: Type.Union([Type.Literal('done'), Type.Literal('not_done')]),
                        externalId: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
                        externalUrl: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
                    },
                    { additionalProperties: false }
                ),
                detail: {
                    operationId: 'resolveUncertainPublicationPlatformAction',
                    summary: 'Record an observed platform outcome and release the action',
                    description:
                        'Requires publication:dispatch. Reviewing a remote removal also requires publication:remove_remote. Check the platform and read the pending action before submitting. For a thread removal, confirm completion only after checking every message. Supply the platform identifier for a published quote post, or for a completed repost or comment if available.',
                    tags: ['Publications'],
                },
                response: { 200: Type.Object({ resolved: Type.Literal(true) }), ...errors },
            },
            async ({ params, user, body, status, authMethod, apiKeyPermissions }) => {
                const role = (await access.getProjectMembership(params.projectId, user.id))?.role
                if (role !== 'owner' && role !== 'editor') return status(403, forbidden)
                const dedicated = dedicatedCapabilities[body.action]
                if (
                    authMethod === 'user_api_key' &&
                    dedicated &&
                    !apiKeyHasCapability(apiKeyPermissions ?? null, dedicated)
                )
                    return status(403, {
                        error: {
                            code: 'insufficient_api_key_permissions',
                            message: `Reviewing this action also requires ${dedicated}`,
                        },
                    })
                if (body.action === 'quote') {
                    const externalId = body.externalId?.trim()
                    if (body.observed === 'done' && !externalId)
                        return status(400, {
                            error: {
                                code: 'invalid_input',
                                message: 'Enter the platform identifier of the quote post',
                            },
                        })
                    // The link is stored and drawn as one, so it follows the same rule as the
                    // Studio field and every other endpoint that records one (GH #471).
                    const link = publishedLinkDecision(body.externalUrl)
                    if (link.kind === 'refuse') return status(400, invalidPublishedLink)
                    const resolved = await store.resolveQuote(
                        [params.projectId, params.publicationId],
                        body.attemptId,
                        async () => {
                            const outcome = await manual.reconcileAmbiguousPublication({
                                ...params,
                                subjectId: user.id,
                                resolution: body.observed === 'done' ? 'published' : 'failed',
                                externalId,
                                externalUrl:
                                    body.observed === 'done' && link.kind === 'record'
                                        ? link.externalUrl
                                        : undefined,
                                reviewedQuoteAttemptId: body.attemptId,
                                errorMessage:
                                    'Checked on the platform and found the quote post was not published',
                            })
                            return outcome.kind === 'reconciled'
                        }
                    )
                    if (resolved) return { resolved: true as const }
                    return status(409, {
                        error: {
                            code: 'write_conflict',
                            message:
                                'This action is no longer available for review. Refresh and check its status',
                        },
                    })
                }
                const replacesPreviousPin =
                    body.action === 'pin' && body.observed === 'done'
                        ? (await pin.describe({ ...params, subjectId: user.id }, false))
                              ?.replacesPrevious
                        : undefined
                const result = await store.resolve({
                    replacesPreviousPin,
                    ...params,
                    ...body,
                    action: body.action,
                    role,
                    subjectId: user.id,
                    externalId: body.externalId?.trim() || undefined,
                    now: Date.now(),
                })
                if (result === 'forbidden') return status(403, forbidden)
                if (result === 'conflict')
                    return status(409, {
                        error: {
                            code: 'write_conflict',
                            message:
                                'This action is no longer available for review. Refresh and check its status',
                        },
                    })
                return { resolved: true as const }
            }
        )
}
