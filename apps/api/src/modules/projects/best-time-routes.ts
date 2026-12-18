import type { BestTimeStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse, projectParams } from './models'
import type { AuthenticatedElysia } from './types'

const bestTimeSlotSchema = Type.Object({
    weekday: Type.Integer({ minimum: 0, maximum: 6 }),
    hour: Type.Integer({ minimum: 0, maximum: 23 }),
    score: Type.Number({ minimum: 0 }),
    sampleSize: Type.Integer({ minimum: 1 }),
})

export interface ChannelBestTimeResponse {
    readonly timeZone: string
    readonly status: 'ok' | 'insufficient'
    readonly sampleSize: number
    readonly slots: readonly {
        readonly weekday: number
        readonly hour: number
        readonly score: number
        readonly sampleSize: number
    }[]
}

const bestTimeResponseSchema = Type.Unsafe<ChannelBestTimeResponse>(
    Type.Object({
        timeZone: Type.String({ minLength: 1 }),
        status: Type.Union([Type.Literal('ok'), Type.Literal('insufficient')]),
        sampleSize: Type.Integer({ minimum: 0 }),
        slots: Type.Array(bestTimeSlotSchema),
    })
)

export function registerBestTimeRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    bestTime: BestTimeStore
) {
    return app.get(
        '/api/projects/:projectId/channels/:channelId/best-time',
        {
            auth: true,
            params: Type.Intersect([
                projectParams,
                Type.Object({ channelId: Type.String({ minLength: 1 }) }),
            ]),
            response: {
                200: bestTimeResponseSchema,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
            },
            detail: {
                operationId: 'getChannelBestTime',
                summary: 'Read the best-time hint for a channel',
                description:
                    'Ranks the weekday and hour slots a channel own published posts did best in, scored from the engagement providers already collected and normalized by the channel median engagement. Slots are read in the project time zone over the last 180 days. status is insufficient when fewer than 20 posts carry a measured engagement signal, or when no slot reaches the minimum sample of 3 posts; slots is empty then. Publication counts alone never rank a slot.',
                tags: ['Analytics'],
            },
        },
        async ({ params, status, user }) => {
            const result = await bestTime.getChannelBestTime({
                projectId: params.projectId,
                channelId: params.channelId,
                subjectId: user.id,
            })
            if (result === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project or channel not found' },
                })
            }
            const body: ChannelBestTimeResponse = {
                timeZone: result.timeZone,
                status: result.result.status,
                sampleSize: result.result.sampleSize,
                slots: result.result.status === 'ok' ? result.result.slots : [],
            }
            return body
        }
    )
}
