import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'
import { readConnectionForm } from '../../providers/connection-forms'
import type { PublisherRuntime } from '../publishers/runtime'
import { builtInChannelProfilePresets } from './channel-profile-presets'
import { channelProfilePresetsSchema } from './models'

const errorResponse = Type.Object({
    error: Type.Object({
        code: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1 }),
    }),
})

export function registerChannelProfilePresetRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime
) {
    return app.get(
        '/api/channel-profile-presets',
        {
            auth: true,
            response: {
                200: channelProfilePresetsSchema,
                401: errorResponse,
                403: errorResponse,
            },
            detail: {
                operationId: 'listChannelProfilePresets',
                summary: 'List reusable built-in channel profile presets',
                tags: ['Channels'],
            },
        },
        async () => ({
            presets: await Promise.all(
                builtInChannelProfilePresets.map(async preset => {
                    const connection = await readConnectionForm(preset.id, publisher)
                    return connection === undefined ? preset : { ...preset, connection }
                })
            ),
        })
    )
}
