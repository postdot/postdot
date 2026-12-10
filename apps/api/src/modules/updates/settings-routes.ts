import type { AccessStore, InstallationUpdateSettingsStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

export const updateSettingsSchema = Type.Object({
    checkForUpdates: Type.Boolean(),
})

export const updateSettingsInputSchema = Type.Object({
    checkForUpdates: Type.Boolean(),
})

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

export function registerUpdateSettingsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    updateSettings: InstallationUpdateSettingsStore
) {
    return app
        .get(
            '/api/settings/updates',
            {
                auth: true,
                response: {
                    200: updateSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getUpdateSettings',
                    summary: 'Read whether Studio checks GitHub for a newer release',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const current = await updateSettings.read()
                return { checkForUpdates: current.checkForUpdates }
            }
        )
        .put(
            '/api/settings/updates',
            {
                auth: true,
                body: updateSettingsInputSchema,
                response: {
                    200: updateSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'saveUpdateSettings',
                    summary: 'Decide whether Studio checks GitHub for a newer release',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const saved = await updateSettings.write({ checkForUpdates: body.checkForUpdates })
                return { checkForUpdates: saved.checkForUpdates }
            }
        )
}
