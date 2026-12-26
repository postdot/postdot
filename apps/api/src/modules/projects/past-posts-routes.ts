import { pastPostsLimits, pastPostsRanges } from '@postdot/core'
import type { PastPostImport } from '@postdot/db'
import { Type } from 'typebox'

import { PastPostsError, type PastPostsService, type PastPostsStatus } from '../past-posts/service'
import { errorResponse } from './models'
import type { AuthenticatedElysia } from './types'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const params = Type.Object({ projectId: id, channelId: id })
const count = Type.Integer({ minimum: 0 })
const time = Type.Union([Type.Integer(), Type.Null()])
const range = Type.Enum([...pastPostsRanges])

const importSchema = Type.Object({
    state: Type.Enum(['queued', 'running', 'stopped', 'completed', 'failed']),
    /** Why it could not go on. Starting it again continues from there. */
    problem: Type.Union([
        Type.Enum([
            'reconnect',
            'forbidden',
            'missing_permission',
            'unavailable',
            'invalid_response',
            'channel_changed',
        ]),
        Type.Null(),
    ]),
    range,
    since: time,
    copyPictures: Type.Boolean(),
    /** Posts brought by this import, those that joined another post included. */
    brought: count,
    joined: count,
    alreadyHere: count,
    leftOut: count,
    pictures: count,
    picturesMissed: count,
    /** Whether older posts are left on the network, for the next run. */
    more: Type.Boolean(),
    /** When it goes on, while the network asks for a pause. */
    resumeAt: time,
    startedAt: Type.Integer(),
    updatedAt: Type.Integer(),
    finishedAt: time,
})
const statusSchema = Type.Object({
    channelId: id,
    network: Type.Union([Type.String(), Type.Null()]),
    available: Type.Boolean(),
    unavailable: Type.Union([
        Type.Enum([
            'no_reliable_history',
            'wider_authorization',
            'billed_reads_off',
            'manual_channel',
            'not_connected',
        ]),
        Type.Null(),
    ]),
    billed: Type.Boolean(),
    limits: Type.Object({ posts: count, picturesPerPost: count, pictureBytes: count }),
    import: Type.Union([importSchema, Type.Null()]),
    imported: count,
    removes: count,
    keeps: count,
})

const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
}
const shown = (current: PastPostImport | null) =>
    current === null
        ? null
        : {
              state: current.state,
              problem: current.problem,
              range: current.range,
              since: current.since,
              copyPictures: current.copyPictures,
              brought: current.brought,
              joined: current.joined,
              alreadyHere: current.alreadyHere,
              leftOut: current.leftOut,
              pictures: current.pictures,
              picturesMissed: current.picturesMissed,
              more:
                  current.cursor !== null &&
                  current.state !== 'queued' &&
                  current.state !== 'running',
              resumeAt: current.resumeAt,
              startedAt: current.startedAt,
              updatedAt: current.updatedAt,
              finishedAt: current.finishedAt,
          }
const answer = (status: PastPostsStatus) => ({ ...status, import: shown(status.import) })
const refusal = (error: unknown) => {
    if (!(error instanceof PastPostsError)) throw error
    return {
        status: error.status,
        body: { error: { code: error.code, message: error.message } },
    }
}
const path = '/api/projects/:projectId/channels/:channelId/past-posts'

export function registerPastPostsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    service: PastPostsService
) {
    return app
        .get(
            '/api/projects/:projectId/past-posts',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                response: {
                    200: Type.Object({
                        channels: Type.Array(
                            Type.Object({
                                channelId: id,
                                import: Type.Union([importSchema, Type.Null()]),
                                imported: count,
                            })
                        ),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listPastPosts',
                    summary: 'List the channels whose past posts were brought, or are on their way',
                    tags: ['Channels'],
                },
            },
            async ({ user, params: { projectId }, status }) => {
                try {
                    const channels = await service.list(user.id, projectId)
                    return {
                        channels: channels.map(channel => ({
                            ...channel,
                            import: shown(channel.import),
                        })),
                    }
                } catch (error) {
                    const refused = refusal(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .get(
            path,
            {
                auth: true,
                params,
                response: { 200: statusSchema, ...errors },
                detail: {
                    operationId: 'getPastPosts',
                    summary: 'Read what can be brought from a network, and where an import stands',
                    description:
                        'Says whether the past posts of the connected account can be brought, or why not, follows an import that runs, and tells what removing imported posts would take away.',
                    tags: ['Channels'],
                },
            },
            async ({ user, params: { channelId, projectId }, status }) => {
                try {
                    return answer(await service.status(user.id, projectId, channelId))
                } catch (error) {
                    const refused = refusal(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .post(
            path,
            {
                auth: true,
                params,
                body: Type.Object({
                    range,
                    /** The first four of a post, reduced. Videos stay on the network. */
                    copyPictures: Type.Optional(Type.Boolean()),
                    /** Posts that may be read at most. Required where the network bills them. */
                    maximum: Type.Optional(
                        Type.Integer({ minimum: 5, maximum: pastPostsLimits.reads })
                    ),
                }),
                response: { 200: statusSchema, ...errors },
                detail: {
                    operationId: 'bringPastPosts',
                    summary: 'Bring the past posts of a channel from its network',
                    description:
                        'Runs on the server and answers at once: read getPastPosts to follow it. A run that was stopped or failed goes on where it was, and a later one adds only what is new. Nobody is notified, and nothing is published.',
                    tags: ['Channels'],
                },
            },
            async ({ user, params: { channelId, projectId }, body, status }) => {
                try {
                    return answer(
                        await service.start(user.id, projectId, channelId, {
                            range: body.range,
                            copyPictures: body.copyPictures ?? true,
                            ...(body.maximum === undefined ? {} : { maximum: body.maximum }),
                        })
                    )
                } catch (error) {
                    const refused = refusal(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .post(
            `${path}/stop`,
            {
                auth: true,
                params,
                response: { 200: statusSchema, ...errors },
                detail: {
                    operationId: 'stopPastPosts',
                    summary: 'Stop bringing past posts',
                    description: 'What arrived stays, and bringPastPosts goes on from there.',
                    tags: ['Channels'],
                },
            },
            async ({ user, params: { channelId, projectId }, status }) => {
                try {
                    return answer(await service.stop(user.id, projectId, channelId))
                } catch (error) {
                    const refused = refusal(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .delete(
            path,
            {
                auth: true,
                params,
                response: {
                    200: Type.Object({ removed: count, kept: count }),
                    ...errors,
                },
                detail: {
                    operationId: 'removePastPosts',
                    summary: 'Remove the imported posts of a channel from Postdot',
                    description:
                        'Takes away the imported posts nobody worked on in Postdot since, and keeps the others. Nothing is removed from the network.',
                    tags: ['Channels'],
                },
            },
            async ({ user, params: { channelId, projectId }, status }) => {
                try {
                    return await service.undo(user.id, projectId, channelId)
                } catch (error) {
                    const refused = refusal(error)
                    return status(refused.status, refused.body)
                }
            }
        )
}
