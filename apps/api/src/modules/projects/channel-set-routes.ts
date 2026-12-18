import { channelSetNameMaxLength, channelSetChannelLimit } from '@postdot/core'
import { Type } from 'typebox'

import { ChannelSetError, type ProjectChannelSetService } from './channel-sets'
import { errorResponse } from './models'
import type { AuthenticatedElysia } from './types'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const revision = Type.Integer({ minimum: 1 })
const nullableText = Type.Union([Type.String(), Type.Null()])
const name = Type.String({ minLength: 1, maxLength: channelSetNameMaxLength })
const channelIds = Type.Array(id, { maxItems: channelSetChannelLimit })

export const channelSetSchema = Type.Object({
    id,
    projectId: id,
    name,
    channelIds,
    /** The stored channels that can still be published to; archived ones are skipped. */
    activeChannelIds: channelIds,
    createdBy: nullableText,
    createdByName: nullableText,
    updatedBy: nullableText,
    updatedByName: nullableText,
    revision,
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})

const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
}
const responseError = (error: ChannelSetError) => ({
    error: { code: error.code, message: error.message },
})
const path = '/api/projects/:projectId/channel-sets'

export function registerProjectChannelSetRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    service: ProjectChannelSetService
) {
    return app
        .get(
            path,
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                response: {
                    200: Type.Object({
                        channelSets: Type.Array(channelSetSchema),
                        canManage: Type.Boolean(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listChannelSets',
                    summary: 'List the named channel sets of a project',
                    description:
                        'Each set carries channelIds as stored and activeChannelIds, the subset one click on the set selects. A channel archived or unshared after the set was written stays in channelIds and is skipped in activeChannelIds.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                try {
                    const channelSets = await service.list(user.id, params.projectId)
                    return {
                        channelSets,
                        canManage: await service.canManage(user.id, params.projectId),
                    }
                } catch (error) {
                    if (!(error instanceof ChannelSetError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .post(
            path,
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                body: Type.Object({ name, channelIds }),
                response: { 201: channelSetSchema, ...errors },
                detail: {
                    operationId: 'createChannelSet',
                    summary: 'Create a named channel set',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    const set = await service.save(user.id, params.projectId, body)
                    return status(201, set)
                } catch (error) {
                    if (!(error instanceof ChannelSetError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .patch(
            `${path}/:setId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, setId: id }),
                body: Type.Object({
                    name: Type.Optional(name),
                    channelIds: Type.Optional(channelIds),
                    revision,
                }),
                response: { 200: channelSetSchema, ...errors },
                detail: {
                    operationId: 'updateChannelSet',
                    summary: 'Rename a channel set or change its channels',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                try {
                    return await service.save(
                        user.id,
                        params.projectId,
                        {
                            ...(body.name === undefined ? {} : { name: body.name }),
                            ...(body.channelIds === undefined
                                ? {}
                                : { channelIds: body.channelIds }),
                        },
                        { id: params.setId, revision: body.revision }
                    )
                } catch (error) {
                    if (!(error instanceof ChannelSetError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
        .delete(
            `${path}/:setId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, setId: id }),
                query: Type.Object({ revision: Type.Optional(Type.Integer({ minimum: 1 })) }),
                response: { 200: Type.Object({ deleted: Type.Literal(true) }), ...errors },
                detail: {
                    operationId: 'deleteChannelSet',
                    summary: 'Delete a channel set',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, query, status }) => {
                try {
                    await service.remove(user.id, params.projectId, params.setId, query.revision)
                    return { deleted: true as const }
                } catch (error) {
                    if (!(error instanceof ChannelSetError)) throw error
                    return status(error.status, responseError(error))
                }
            }
        )
}
