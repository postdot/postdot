import { Type } from 'typebox'

import { auditEventSchema, errorResponse, projectParams } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/** The read is bounded so one call cannot pull a whole project history into a reply. */
export const auditEventDefaultPageSize = 100
export const auditEventMaximumPageSize = 100

const projectActivityEntrySchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    actorId: Type.String({ minLength: 1 }),
    actorName: Type.String(),
    action: Type.String({ minLength: 1 }),
    entityType: Type.String({ minLength: 1 }),
    entityId: Type.String({ minLength: 1 }),
    postId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    postTitle: Type.Union([Type.String(), Type.Null()]),
    publicationId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    channelId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    channelName: Type.Union([Type.String(), Type.Null()]),
    metadata: Type.Record(Type.String(), Type.Unknown()),
    createdAt: Type.Integer({ minimum: 0 }),
})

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
                    200: Type.Object({ entries: Type.Array(projectActivityEntrySchema) }),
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
                const entries = await manualStore.listProjectActivity({
                    projectId: params.projectId,
                    subjectId: user.id,
                    personUserId: query.personUserId ?? null,
                    kind: query.kind ?? null,
                    limit: query.limit ?? auditEventDefaultPageSize,
                })
                if (entries === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return {
                    entries: entries.map(entry => ({
                        ...entry,
                        metadata: { ...entry.metadata },
                    })),
                }
            }
        )
}
