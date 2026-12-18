import type { AccessStore, ChannelGifSettingsStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import { channelParams } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

/**
 * The channel's opt-in to downloading a provider GIF at publish time and re-uploading it.
 *
 * The switch is the key holder's own acceptance of the provider's terms, so only an
 * installation administrator may turn it on. Every member who can see the channel may read it,
 * because the composer and the publication result must be able to explain themselves.
 */

const adminRequired = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

const channelNotFound = {
    error: { code: 'not_found', message: 'Channel not found' },
}

export const channelGifSettingsSchema = Type.Object({
    /** Off unless the key holder turned it on for this channel. */
    reupload: Type.Boolean(),
})

export interface ChannelGifChannel {
    readonly id: string
}

export interface ChannelGifRoutesOptions {
    readonly access: AccessStore
    /** Absent in a minimal app with no database: the switch always reads as off. */
    readonly settings?: Pick<ChannelGifSettingsStore, 'read' | 'write'>
    /** The channels of one project the caller can see, or null when the project is not theirs. */
    readonly listChannels: (
        projectId: string,
        subjectId: string
    ) => Promise<readonly ChannelGifChannel[] | null>
}

export function registerChannelGifRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    { access, settings, listChannels }: ChannelGifRoutesOptions
) {
    const findChannel = async (projectId: string, channelId: string, subjectId: string) => {
        const channels = await listChannels(projectId, subjectId)
        return channels?.find(channel => channel.id === channelId) ?? null
    }

    return app
        .get(
            '/api/projects/:projectId/channels/:channelId/gif',
            {
                auth: true,
                params: channelParams,
                response: {
                    200: channelGifSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getChannelGif',
                    summary: 'Read the channel GIF upload opt-in',
                    description:
                        'Whether Postdot may download a provider GIF at publish time and upload it through this platform. Off means the GIF is left out of this channel.',
                    tags: ['Channels'],
                },
            },
            async ({ params, status, user }) => {
                const channel = await findChannel(params.projectId, params.channelId, user.id)
                if (channel === null) return status(404, channelNotFound)
                return {
                    reupload: settings === undefined ? false : await settings.read(channel.id),
                }
            }
        )
        .put(
            '/api/projects/:projectId/channels/:channelId/gif',
            {
                auth: true,
                params: channelParams,
                body: Type.Object({ reupload: Type.Boolean() }),
                response: {
                    200: channelGifSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'configureChannelGif',
                    summary: 'Choose whether this channel may upload GIFs',
                    description:
                        'Downloading a provider GIF and re-uploading it may conflict with the provider terms. The person who registered the provider key accepts them, so an installation administrator makes this choice per channel.',
                    tags: ['Channels'],
                },
            },
            async ({ params, body, status, user }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                const channel = await findChannel(params.projectId, params.channelId, user.id)
                if (channel === null) return status(404, channelNotFound)
                if (settings === undefined)
                    return status(503, {
                        error: {
                            code: 'gif_picker_unavailable',
                            message: 'This installation cannot store channel GIF settings',
                        },
                    })
                return { reupload: await settings.write(channel.id, body.reupload) }
            }
        )
}
