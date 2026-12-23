import { Type } from 'typebox'

import {
    auditEventSchema,
    errorResponse,
    projectActivityEntrySchema,
    projectParams,
} from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/** The read is bounded so one call cannot pull a whole project history into a reply. */
export const auditEventDefaultPageSize = 100
export const auditEventMaximumPageSize = 100

export function registerAuditEventRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore
) {
    return app
        .get(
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
        .get(
            '/api/projects/:projectId/activity',
            {
                auth: true,
                params: projectParams,
                query: Type.Object({
                    limit: Type.Optional(
                        Type.Integer({
                            minimum: 1,
                            maximum: auditEventMaximumPageSize,
                            description: `Entries to return, newest first. Defaults to ${auditEventDefaultPageSize}, at most ${auditEventMaximumPageSize}.`,
                        })
                    ),
                    cursor: Type.Optional(
                        Type.String({
                            minLength: 1,
                            maxLength: 100,
                            description:
                                'The nextCursor of the previous page, to read older entries.',
                        })
                    ),
                    personUserId: Type.Optional(
                        Type.String({
                            minLength: 1,
                            description: 'Only entries by this project member.',
                        })
                    ),
                    kind: Type.Optional(
                        Type.Union([
                            Type.Literal('post'),
                            Type.Literal('publication'),
                            Type.Literal('comment'),
                            Type.Literal('approval'),
                            Type.Literal('channel'),
                        ])
                    ),
                }),
                response: {
                    200: Type.Object({
                        entries: Type.Array(projectActivityEntrySchema),
                        nextCursor: Type.Union([Type.String(), Type.Null()]),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listProjectActivity',
                    summary: 'List named project activity, newest first',
                    tags: ['Audit'],
                },
            },
            async ({ params, query, status, user }) => {
                const page = await manualStore.listProjectActivity({
                    projectId: params.projectId,
                    subjectId: user.id,
                    personUserId: query.personUserId ?? null,
                    kind: query.kind ?? null,
                    after: query.cursor ?? null,
                    limit: query.limit ?? auditEventDefaultPageSize,
                })
                if (page === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return {
                    nextCursor: page.nextCursor,
                    entries: page.entries.map(entry => ({
                        ...entry,
                        metadata: { ...entry.metadata },
                    })),
                }
            }
        )
}
