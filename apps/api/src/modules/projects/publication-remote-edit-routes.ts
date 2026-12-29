import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse, publicationParams, remoteEditContentSchema } from './models'
import type { PublicationRemoteEditService } from './publication-remote-edit-service'
import type { AuthenticatedElysia } from './types'

const nullableString = Type.Union([Type.String({ maxLength: 2048 }), Type.Null()])
const outcomeSchema = Type.Union([
    Type.Object({ state: Type.Literal('updated') }),
    Type.Object({
        state: Type.Union([Type.Literal('failed'), Type.Literal('uncertain')]),
        code: Type.String(),
        message: Type.String(),
    }),
])
const errors = {
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
    422: errorResponse,
}
const path = '/api/projects/:projectId/publications/:publicationId/edit-remote'
const forbidden = {
    error: {
        code: 'forbidden',
        message: 'Only project owners and editors can edit posts on the platform',
    },
}

export function registerPublicationRemoteEditRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    remoteEdit: PublicationRemoteEditService,
    access: AccessStore
) {
    return app
        .get(
            path,
            {
                auth: true,
                detail: {
                    operationId: 'getPublicationPlatformEdit',
                    summary: 'Read the editable fields of a published channel version',
                    description:
                        'Returns the editable content, platform limits, and remote identifiers to pass when editing on the platform.',
                    tags: ['Publications'],
                },
                params: publicationParams,
                response: {
                    200: Type.Object({
                        fields: Type.Array(Type.KeyOf(remoteEditContentSchema)),
                        content: remoteEditContentSchema,
                        maxTextLength: Type.Optional(Type.Number()),
                        notice: Type.Optional(
                            Type.Union([
                                Type.Literal('poll_votes'),
                                Type.Literal('caption'),
                                Type.Literal('one_edit'),
                            ])
                        ),
                        revision: nullableString,
                        externalId: Type.String(),
                    }),
                    ...errors,
                },
            },
            async ({ params, user, status }) => {
                if (!(await access.getProjectMembership(params.projectId, user.id)))
                    return status(403, forbidden)
                const result = await remoteEdit.describe({ ...params, subjectId: user.id })
                if (result.kind === 'available') {
                    const { content, fields, ...details } = result.description
                    return {
                        ...details,
                        fields: [...fields],
                        content: { ...content, tags: content.tags ? [...content.tags] : undefined },
                    }
                }
                if (result.kind === 'not_found')
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                return status(409, { error: { code: 'unsupported', message: result.message } })
            }
        )
        .post(
            path,
            {
                auth: true,
                detail: {
                    operationId: 'editPublicationOnPlatform',
                    summary: 'Edit a published channel version on its platform',
                    description:
                        'Applies only the supplied editable fields. Pass the external identifier and revision from the edit details. Reuse the request ID for retries of the same request. Requires publication:dispatch.',
                    tags: ['Publications'],
                },
                params: publicationParams,
                body: Type.Object(
                    {
                        requestId: Type.String({ minLength: 1, maxLength: 128 }),
                        expectedExternalId: Type.String({ minLength: 1, maxLength: 2048 }),
                        expectedRevision: nullableString,
                        content: remoteEditContentSchema,
                    },
                    { additionalProperties: false }
                ),
                response: { 200: outcomeSchema, ...errors },
            },
            async ({ params, body, user, status }) => {
                const membership = await access.getProjectMembership(params.projectId, user.id)
                if (membership?.role !== 'owner' && membership?.role !== 'editor')
                    return status(403, forbidden)
                const result = await remoteEdit.edit({ ...params, ...body, subjectId: user.id })
                if (result.kind === 'completed') return result.outcome
                if (result.kind === 'not_found')
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                if (result.kind === 'invalid_content')
                    return status(422, { error: { code: result.kind, message: result.message } })
                const messages = {
                    write_conflict:
                        'The publication changed or another platform action is running. Refresh and review before editing',
                    destination_changed:
                        'The channel is connected to a different account. Edit the post on the platform',
                    reconnect_required: 'Reconnect the channel before editing this post',
                    in_progress: 'This edit is already in progress',
                }
                return status(409, {
                    error: {
                        code: result.kind,
                        message:
                            result.kind === 'unsupported' ? result.message : messages[result.kind],
                    },
                })
            }
        )
}
