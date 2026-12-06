import type { AccessStore, InstallationSecuritySettingsStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

export const securitySettingsSchema = Type.Object({
    requireTwoFactor: Type.Boolean(),
})

export const securitySettingsInputSchema = Type.Object({
    requireTwoFactor: Type.Boolean(),
})

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

export function registerSecuritySettingsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    securitySettings: InstallationSecuritySettingsStore
) {
    return app
        .get(
            '/api/settings/security',
            {
                auth: true,
                response: {
                    200: securitySettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getSecuritySettings',
                    summary: 'Read installation sign-in security policy',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const current = await securitySettings.read()
                return { requireTwoFactor: current.requireTwoFactor }
            }
        )
        .put(
            '/api/settings/security',
            {
                auth: true,
                body: securitySettingsInputSchema,
                response: {
                    200: securitySettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'saveSecuritySettings',
                    summary: 'Update installation sign-in security policy',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const saved = await securitySettings.write({
                    requireTwoFactor: body.requireTwoFactor,
                })
                return { requireTwoFactor: saved.requireTwoFactor }
            }
        )
}
