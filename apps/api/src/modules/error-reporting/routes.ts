import { errorReportingDsnMaxLength, parseErrorReportingDsn } from '@postdot/browser-errors/dsn'
import type { AccessStore, InstallationErrorReportingStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

const settingsSchema = Type.Object({
    enabled: Type.Boolean(),
    dsn: Type.Union([
        Type.String({ minLength: 1, maxLength: errorReportingDsnMaxLength }),
        Type.Null(),
    ]),
})
const forbidden = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

export function registerErrorReportingRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    settings: InstallationErrorReportingStore
) {
    return app
        .get(
            '/api/settings/error-reporting',
            {
                auth: true,
                response: { 200: settingsSchema, 401: errorResponse, 403: errorResponse },
                detail: {
                    operationId: 'getErrorReportingSettings',
                    summary: 'Read Studio error reporting settings for this installation',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status, set }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, forbidden)
                set.headers['cache-control'] = 'no-store'
                const { enabled, dsn } = await settings.read()
                return { enabled, dsn }
            }
        )
        .put(
            '/api/settings/error-reporting',
            {
                auth: true,
                body: settingsSchema,
                response: {
                    200: settingsSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'saveErrorReportingSettings',
                    summary: 'Save Studio error reporting settings for this installation',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status, set }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, forbidden)
                if (body.dsn === null ? body.enabled : parseErrorReportingDsn(body.dsn) === null)
                    return status(400, {
                        error: {
                            code: 'invalid_input',
                            message: 'Enter a valid error tracker DSN',
                        },
                    })
                set.headers['cache-control'] = 'no-store'
                await settings.write(body)
                return body
            }
        )
}
