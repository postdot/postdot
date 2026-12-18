import { Type } from 'typebox'

import { auditEventSchema, errorResponse, projectParams } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/** The read is bounded so one call cannot pull a whole project history into a reply. */
export const auditEventDefaultPageSize = 100
export const auditEventMaximumPageSize = 100

export function registerAuditEventRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore
) {
    return app.get(
        '/api/projects/:projectId/audit-events',
        {
            auth: true,
            params: projectParams,
            query: Type.Object({
                limit: Type.Optional(
                    Type.Integer({
                        minimum: 1,
                        maximum: auditEventMaximumPageSize,
                        description: `Events to return, newest first. Defaults to ${auditEventDefaultPageSize}, at most ${auditEventMaximumPageSize}.`,
                    })
                ),
            }),
            response: {
                200: Type.Object({ events: Type.Array(auditEventSchema) }),
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
            },
            detail: {
                operationId: 'listProjectAuditEvents',
                summary: 'List the audit events for a project',
                tags: ['Audit'],
            },
        },
        async ({ params, query, status, user }) => {
            const events = await manualStore.listAuditEvents(
                params.projectId,
                user.id,
                query.limit ?? auditEventDefaultPageSize
            )
            if (events === null) {
                return status(404, {
                    error: { code: 'not_found', message: 'Project not found' },
                })
            }
            return { events }
        }
    )
}
