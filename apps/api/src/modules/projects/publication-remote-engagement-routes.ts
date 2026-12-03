import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse, publicationParams } from './models'
import type { PublicationRemotePinService } from './publication-remote-pin-service'
import type { AuthenticatedElysia } from './types'

const path = '/api/projects/:projectId/publications/:publicationId/engagement-remote'
const engagementAction = Type.Union([Type.Literal('like'), Type.Literal('repost')])
const nullableString = Type.Union([Type.String(), Type.Null()])
const errors = { 401: errorResponse, 403: errorResponse, 404: errorResponse, 409: errorResponse }
const forbidden = {
    error: {
        code: 'forbidden',
        message: 'Only project owners and editors can change platform engagement',
    },
}
const notFound = { error: { code: 'not_found', message: 'Publication not found' } }

export function registerPublicationRemoteEngagementRoutes<
    const Routes extends Record<string, unknown>,
>(
    app: AuthenticatedElysia<Routes>,
    services: Record<'like' | 'repost', PublicationRemotePinService>,
    access: AccessStore
) {
    return app
        .get(
            path,
            {
                auth: true,
                detail: {
                    operationId: 'getPublicationPlatformEngagement',
                    summary: 'Read the availability and state of a reaction or repost',
                    description:
                        'Set refresh to reconcile saved state where the platform exposes it.',
                    tags: ['Publications'],
                },
                params: publicationParams,
                query: Type.Object({
                    action: engagementAction,
                    refresh: Type.Optional(Type.Literal('true')),
                }),
                response: {
                    200: Type.Object({
                        active: Type.Boolean(),
                        revision: nullableString,
                        externalId: nullableString,
                        reason: nullableString,
                        canUndo: Type.Boolean(),
                        metered: Type.Boolean(),
                    }),
                    ...errors,
                },
            },
            async ({ params, query, user, status }) => {
                const membership = await access.getProjectMembership(params.projectId, user.id)
                if (!membership) return status(403, forbidden)
                const canRefresh = membership.role === 'owner' || membership.role === 'editor'
                const address = { ...params, subjectId: user.id }
                const service = services[query.action]
                const details = await service.describe(
                    address,
                    canRefresh && query.refresh === 'true'
                )
                if (!details) return status(404, notFound)
                return {
                    active: details.pinned,
                    revision: details.revision,
                    externalId: details.externalId,
                    reason: details.reason,
                    canUndo: details.canUndo,
                    metered: details.metered,
                }
            }
        )
        .post(
            path,
            {
                auth: true,
                detail: {
                    operationId: 'setPublicationPlatformEngagement',
                    summary: 'Set or undo a reaction or repost on a published channel version',
                    description:
                        'Requires publication:dispatch. Pass the external identifier and revision from the engagement details. Reuse the request ID for retries of the same request.',
                    tags: ['Publications'],
                },
                params: publicationParams,
                body: Type.Object(
                    {
                        action: engagementAction,
                        active: Type.Boolean(),
                        requestId: Type.String({ minLength: 1, maxLength: 128 }),
                        expectedExternalId: Type.String({ minLength: 1, maxLength: 2048 }),
                        expectedRevision: Type.Union([
                            Type.String({ maxLength: 128 }),
                            Type.Null(),
                        ]),
                    },
                    { additionalProperties: false }
                ),
                response: {
                    200: Type.Union([
                        Type.Object({ state: Type.Literal('updated'), active: Type.Boolean() }),
                        Type.Object({
                            state: Type.Union([Type.Literal('failed'), Type.Literal('uncertain')]),
                            code: Type.String(),
                            message: Type.String(),
                            active: Type.Optional(Type.Boolean()),
                        }),
                    ]),
                    ...errors,
                },
            },
            async ({ params, body, user, status }) => {
                const membership = await access.getProjectMembership(params.projectId, user.id)
                if (membership?.role !== 'owner' && membership?.role !== 'editor')
                    return status(403, forbidden)
                const result = await services[body.action].pin({
                    ...params,
                    ...body,
                    pinned: body.active,
                    subjectId: user.id,
                })
                if (result.kind === 'completed') {
                    const { pinned, ...outcome } = result.outcome
                    if (outcome.state === 'updated')
                        return { state: 'updated' as const, active: pinned === true }
                    return { ...outcome, active: pinned }
                }
                if (result.kind === 'not_found') return status(404, notFound)
                const messages = {
                    unsupported: 'This action is unavailable on the platform',
                    write_conflict:
                        'The post changed or another platform action is running. Refresh and try again',
                    destination_changed:
                        'The channel is connected to a different account. Manage the post on the platform',
                    reconnect_required: 'Reconnect the channel to enable this action',
                    in_progress: 'This action is already in progress',
                }
                return status(409, { error: { code: result.kind, message: messages[result.kind] } })
            }
        )
}
