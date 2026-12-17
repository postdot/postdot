import type { AccessStore, InstallationUpdateSettingsStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import type { UpdateStatusReader } from './release-check'

export const updateSettingsSchema = Type.Object({
    checkForUpdates: Type.Boolean(),
})

export const updateSettingsInputSchema = Type.Object({
    checkForUpdates: Type.Boolean(),
})

export const latestReleaseSchema = Type.Object({
    version: Type.String({
        pattern: '^[0-9]+\\.[0-9]+\\.[0-9]+$',
        description: 'A released stable version such as 0.8.0.',
    }),
    notesUrl: Type.String({ description: 'The release page that opens the notes.' }),
    summary: Type.String({ description: 'Two sentences at most, or empty.' }),
})

export const updateStatusSchema = Type.Object({
    latest: Type.Union([latestReleaseSchema, Type.Null()]),
})

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

export function registerUpdateSettingsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    updateSettings: InstallationUpdateSettingsStore,
    updateStatus: UpdateStatusReader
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
        .get(
            '/api/settings/updates/latest',
            {
                auth: true,
                response: {
                    200: updateStatusSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getUpdateStatus',
                    summary: 'Read the newest stable release, checked by this server',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                // Null covers every quiet answer: the check is off, GitHub is unreachable, or
                // the release it answers is not one Studio can announce.
                return { latest: await updateStatus.latest() }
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
