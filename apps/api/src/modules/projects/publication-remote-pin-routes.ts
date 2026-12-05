import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse, publicationParams } from './models'
import type { PublicationRemotePinService } from './publication-remote-pin-service'
import type { AuthenticatedElysia } from './types'

const nullableString = Type.Union([Type.String(), Type.Null()])
const errors = { 401: errorResponse, 403: errorResponse, 404: errorResponse, 409: errorResponse }
const forbidden = {
    error: {
        code: 'forbidden',
        message: 'Only project owners and editors can change platform pins',
    },
}
const notFound = { error: { code: 'not_found', message: 'Publication not found' } }
const path = '/api/projects/:projectId/publications/:publicationId/pin-remote'

export function registerPublicationRemotePinRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    remotePin: PublicationRemotePinService,
    access: AccessStore
) {
    return app
        .get(
            path,
            {
                auth: true,
                detail: {
                    operationId: 'getPublicationPlatformPin',
                    summary: 'Read pin availability and state for a published channel version',
                    description:
                        'Set refresh to reconcile the saved pin with the platform when the platform exposes its current state.',
                    tags: ['Publications'],
                },
                params: publicationParams,
                query: Type.Object({ refresh: Type.Optional(Type.Literal('true')) }),
                response: {
                    200: Type.Object({
                        pinned: Type.Boolean(),
                        revision: nullableString,
                        externalId: nullableString,
                        reason: nullableString,
                        replacesPrevious: Type.Boolean(),
                    }),
                    ...errors,
                },
            },
            async ({ params, query, user, status }) => {
                const membership = await access.getProjectMembership(params.projectId, user.id)
                if (!membership) return status(403, forbidden)
                const canRefresh = membership.role === 'owner' || membership.role === 'editor'
                const details = await remotePin.describe(
                    { ...params, subjectId: user.id },
                    query.refresh === 'true' && canRefresh
                )
                if (!details) return status(404, notFound)
                const { pinned, revision, externalId, reason, replacesPrevious } = details
                return { pinned, revision, externalId, reason, replacesPrevious }
            }
        )
        .post(
            path,
            {
                auth: true,
                detail: {
                    operationId: 'setPublicationPlatformPin',
                    summary: 'Pin or unpin a published channel version on its platform',
                    description:
                        'Pass the external identifier and revision from the pin details. Reuse the request ID for retries of the same request. Requires publication:dispatch.',
                    tags: ['Publications'],
                },
                params: publicationParams,
                body: Type.Object(
                    {
                        requestId: Type.String({ minLength: 1, maxLength: 128 }),
                        expectedExternalId: Type.String({ minLength: 1, maxLength: 2048 }),
                        expectedRevision: Type.Union([
                            Type.String({ maxLength: 128 }),
                            Type.Null(),
                        ]),
                        pinned: Type.Boolean(),
                    },
                    { additionalProperties: false }
                ),
                response: {
                    200: Type.Union([
                        Type.Object({ state: Type.Literal('updated'), pinned: Type.Boolean() }),
                        Type.Object({
                            state: Type.Union([Type.Literal('failed'), Type.Literal('uncertain')]),
                            code: Type.String(),
                            message: Type.String(),
                            pinned: Type.Optional(Type.Boolean()),
                        }),
                    ]),
                    ...errors,
                },
            },
            async ({ params, body, user, status }) => {
                const membership = await access.getProjectMembership(params.projectId, user.id)
                if (membership?.role !== 'owner' && membership?.role !== 'editor')
                    return status(403, forbidden)
                const result = await remotePin.pin({ ...params, ...body, subjectId: user.id })
                if (result.kind === 'completed') return result.outcome
                if (result.kind === 'not_found') return status(404, notFound)
                const messages = {
                    unsupported: 'This platform does not offer pinning through its API',
                    write_conflict:
                        'The publication changed or another platform action is running. Refresh and try again',
                    destination_changed:
                        'The channel is connected to a different account. Manage the pin on the platform',
                    reconnect_required: 'Reconnect the channel to pin posts',
                    in_progress: 'This pin change is already in progress',
                }
                return status(409, { error: { code: result.kind, message: messages[result.kind] } })
            }
        )
}
