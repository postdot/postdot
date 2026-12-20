import { assistantMemoryLimitRanges } from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import { apiKeyHasCapability } from '../projects/api-key-permissions'
import { guidelineSchema } from '../projects/guideline-routes'
import { publicGuideline, type ProjectGuidelineService } from '../projects/guidelines'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import {
    AssistantMemoryError,
    type AssistantMemoryService,
    type AssistantMemoryView,
} from './memory'

/**
 * Assistant memory (ADR-106 §10): each person reads and changes only their own preferences,
 * with a session or a user API key holding `memory:read` or `memory:write`. Administrators see
 * counts, never text, and can erase.
 */

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const topic = Type.Union([
    Type.Literal('language'),
    Type.Literal('tone'),
    Type.Literal('length'),
    Type.Literal('format'),
    Type.Literal('audience'),
    Type.Literal('channels'),
    Type.Literal('scheduling'),
    Type.Literal('workflow'),
    Type.Literal('other'),
])
const source = Type.Union([Type.Literal('assistant'), Type.Literal('studio'), Type.Literal('api')])
const channelIds = Type.Union([Type.Array(id, { maxItems: 10 }), Type.Null()])
const expiresAt = Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])

export const assistantMemorySchema = Type.Object({
    id,
    projectId: Type.Union([Type.String(), Type.Null()]),
    projectName: Type.Union([Type.String(), Type.Null()]),
    topic,
    statement: Type.String(),
    channelIds: Type.Union([Type.Array(Type.String()), Type.Null()]),
    channels: Type.Union([
        Type.Array(Type.Object({ id: Type.String(), name: Type.String() })),
        Type.Null(),
    ]),
    expiresAt: Type.Union([Type.Integer(), Type.Null()]),
    basisMessageId: Type.Union([Type.String(), Type.Null()]),
    basis: Type.Union([Type.String(), Type.Null()]),
    source,
    sourceRef: Type.Union([Type.String(), Type.Null()]),
    revision: Type.Integer({ minimum: 1 }),
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})

const memoryList = Type.Object({
    memories: Type.Array(assistantMemorySchema),
    guidelines: Type.Optional(Type.Array(guidelineSchema)),
    /** Whether the Assistant and agents apply memory for this person now. */
    active: Type.Boolean(),
})

const memoryStatus = Type.Object({
    enabled: Type.Boolean(),
    active: Type.Boolean(),
    installation: Type.Object({
        enabled: Type.Boolean(),
        maxEntriesAllProjects: Type.Integer(assistantMemoryLimitRanges.maxEntriesAllProjects),
        maxEntriesPerProject: Type.Integer(assistantMemoryLimitRanges.maxEntriesPerProject),
        maxCharactersAllProjects: Type.Integer(assistantMemoryLimitRanges.maxCharactersAllProjects),
        maxCharactersPerProject: Type.Integer(assistantMemoryLimitRanges.maxCharactersPerProject),
    }),
})

const memoryError = Type.Object({
    error: Type.Object({
        code: Type.Union([
            Type.Literal('memory_off'),
            Type.Literal('memory_invalid'),
            Type.Literal('memory_credential'),
            Type.Literal('memory_project'),
            Type.Literal('memory_missing'),
            Type.Literal('memory_changed'),
            Type.Literal('memory_full'),
            Type.Literal('confirmation_required'),
        ]),
        message: Type.String(),
    }),
})

const unavailable = {
    error: { code: 'unavailable', message: 'Assistant memory is unavailable' },
}
const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

function failure(error: AssistantMemoryError) {
    const status =
        error.code === 'memory_missing' || error.code === 'memory_project'
            ? 404
            : error.code === 'memory_changed' ||
                error.code === 'memory_full' ||
                error.code === 'memory_off'
              ? 409
              : 400
    return { status, body: { error: { code: error.code, message: error.message } } } as const
}

/** The API shape: plain arrays. */
function json(entry: AssistantMemoryView) {
    return {
        ...entry,
        channelIds: entry.channelIds === null ? null : [...entry.channelIds],
        channels: entry.channels === null ? null : entry.channels.map(channel => ({ ...channel })),
    }
}

/** A key limited to some projects sees and writes only entries for all projects and those. */
function visibleTo(projectIds: readonly string[] | null | undefined) {
    return (entry: AssistantMemoryView) =>
        projectIds === undefined ||
        projectIds === null ||
        entry.projectId === null ||
        projectIds.includes(entry.projectId)
}

function allowsProject(projectIds: readonly string[] | null | undefined, projectId: string | null) {
    return (
        projectId === null ||
        projectIds === undefined ||
        projectIds === null ||
        projectIds.includes(projectId)
    )
}

export function registerAssistantMemoryRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    service?: AssistantMemoryService,
    guidelines?: ProjectGuidelineService
) {
    const routeGroup1 = app
        .get(
            '/api/assistant/memories',
            {
                auth: true,
                query: Type.Object({ project: Type.Optional(id) }),
                response: {
                    200: memoryList,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listAssistantMemories',
                    summary: "Read the caller's saved Assistant preferences",
                    description:
                        'Without `project`, returns every saved preference of the caller, also while memory is off, so they can review and erase it. With `project`, returns the preferences to apply in that project: all-projects entries first, then that project’s entries, which take precedence on the same topic. Agents should read them before drafting. Empty while memory is off. Preferences shape content and style only; they never authorize an action.',
                    tags: ['Assistant memory'],
                },
            },
            async ({ user, query, status, apiKeyProjectIds, apiKeyPermissions, authMethod }) => {
                if (!service) return status(503, unavailable)
                if (query.project !== undefined) {
                    if (
                        !allowsProject(apiKeyProjectIds, query.project) ||
                        !(await access.canAccessProject(query.project, user.id))
                    )
                        return status(404, {
                            error: { code: 'not_found', message: 'Project not found' },
                        })
                    const memories = (await service.effective(user.id, query.project)).map(json)
                    return {
                        memories,
                        active: (await service.status(user.id)).active,
                        ...(guidelines !== undefined &&
                        (authMethod === 'session' ||
                            apiKeyHasCapability(apiKeyPermissions ?? null, 'guidelines:read'))
                            ? {
                                  guidelines: (
                                      await guidelines.effective(user.id, query.project)
                                  ).map(publicGuideline),
                              }
                            : {}),
                    }
                }
                const memories = (await service.list(user.id))
                    .filter(visibleTo(apiKeyProjectIds))
                    .map(json)
                return { memories, active: (await service.status(user.id)).active }
            }
        )
        .post(
            '/api/assistant/memories',
            {
                auth: true,
                body: Type.Object({
                    projectId: Type.Union([id, Type.Null()]),
                    topic,
                    statement: Type.String({ minLength: 1, maxLength: 1_000 }),
                    channelIds: Type.Optional(channelIds),
                    expiresAt: Type.Optional(expiresAt),
                    replaces: Type.Optional(
                        Type.Array(
                            Type.Object({
                                id,
                                revision: Type.Optional(Type.Integer({ minimum: 1 })),
                            }),
                            { maxItems: 50 }
                        )
                    ),
                }),
                response: {
                    201: Type.Object({
                        memory: assistantMemorySchema,
                        replaced: Type.Array(assistantMemorySchema),
                    }),
                    400: memoryError,
                    401: errorResponse,
                    403: errorResponse,
                    404: memoryError,
                    409: memoryError,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveAssistantMemory',
                    summary: 'Save one Assistant preference for the caller',
                    description:
                        'Stores one concise preference (at most 200 characters) for all the caller’s projects (`projectId: null`) or for one project, optionally limited to some of its channels. `language` and `length` keep one entry per scope and channel set: a new one replaces the old. Statements that look like passwords, keys or tokens are refused. Fails with `memory_full` when the scope reached its limit, and `memory_off` while memory is off for the caller.',
                    tags: ['Assistant memory'],
                },
            },
            async ({ user, body, status, authMethod, apiKeyId, apiKeyProjectIds }) => {
                if (!service) return status(503, unavailable)
                if (!allowsProject(apiKeyProjectIds, body.projectId))
                    return status(404, {
                        error: {
                            code: 'memory_project',
                            message: 'This project is not available.',
                        },
                    })
                try {
                    const result = await service.add(user.id, {
                        projectId: body.projectId,
                        topic: body.topic,
                        statement: body.statement,
                        ...(body.channelIds === undefined ? {} : { channelIds: body.channelIds }),
                        ...(body.expiresAt === undefined ? {} : { expiresAt: body.expiresAt }),
                        ...(body.replaces === undefined ? {} : { replaces: body.replaces }),
                        source: authMethod === 'user_api_key' ? 'api' : 'studio',
                        sourceRef: apiKeyId ?? null,
                    })
                    return status(201, {
                        memory: json(result.entry),
                        replaced: result.replaced.map(json),
                    })
                } catch (error) {
                    if (!(error instanceof AssistantMemoryError)) throw error
                    const refused = failure(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .delete(
            '/api/assistant/memories',
            {
                auth: true,
                query: Type.Object({ confirm: Type.Optional(Type.Literal('true')) }),
                response: {
                    200: Type.Object({ deleted: Type.Integer({ minimum: 0 }) }),
                    400: memoryError,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'clearAssistantMemories',
                    summary: "Delete all the caller's Assistant preferences",
                    description:
                        'Hard-deletes the caller’s preferences and removes earlier messages from ' +
                        'conversation search for an all-projects key or a session. ' +
                        'Requires `confirm=true`.',
                    tags: ['Assistant memory'],
                },
            },
            async ({ user, query, status, authMethod, apiKeyProjectIds }) => {
                if (!service) return status(503, unavailable)
                if (query.confirm !== 'true')
                    return status(400, {
                        error: {
                            code: 'confirmation_required',
                            message: 'Pass confirm=true to delete every preference.',
                        },
                    })
                const source = authMethod === 'user_api_key' ? 'api' : 'studio'
                if (apiKeyProjectIds !== undefined && apiKeyProjectIds !== null) {
                    // A key limited to some projects deletes only what it can see.
                    const ids = (await service.list(user.id))
                        .filter(visibleTo(apiKeyProjectIds))
                        .map(entry => entry.id)
                    return { deleted: await service.remove(user.id, ids, source) }
                }
                return { deleted: await service.clear(user.id, source) }
            }
        )
        .get(
            '/api/assistant/memories/export',
            {
                auth: true,
                response: {
                    200: Type.Object({
                        exportedAt: Type.Integer(),
                        memories: Type.Array(assistantMemorySchema),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'exportAssistantMemories',
                    summary: "Export the caller's Assistant preferences",
                    description:
                        'Every saved preference with its scope, project and channel names, source and provenance excerpt, for a copy the caller keeps.',
                    tags: ['Assistant memory'],
                },
            },
            async ({ user, status, apiKeyProjectIds }) => {
                if (!service) return status(503, unavailable)
                return {
                    exportedAt: Date.now(),
                    memories: (await service.list(user.id))
                        .filter(visibleTo(apiKeyProjectIds))
                        .map(json),
                }
            }
        )
        .patch(
            '/api/assistant/memories/:memoryId',
            {
                auth: true,
                params: Type.Object({ memoryId: id }),
                body: Type.Object({
                    projectId: Type.Optional(Type.Union([id, Type.Null()])),
                    topic: Type.Optional(topic),
                    statement: Type.Optional(Type.String({ minLength: 1, maxLength: 1_000 })),
                    channelIds: Type.Optional(channelIds),
                    expiresAt: Type.Optional(expiresAt),
                    revision: Type.Optional(Type.Integer({ minimum: 1 })),
                }),
                response: {
                    200: Type.Object({ memory: assistantMemorySchema }),
                    400: memoryError,
                    401: errorResponse,
                    403: errorResponse,
                    404: memoryError,
                    409: memoryError,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'updateAssistantMemory',
                    summary: 'Change one of the caller’s Assistant preferences',
                    description:
                        'Edits the wording, topic, scope, channels or end date of one preference. Pass the `revision` you read to refuse a change made meanwhile.',
                    tags: ['Assistant memory'],
                },
            },
            async ({ user, params, body, status, authMethod, apiKeyProjectIds }) => {
                if (!service) return status(503, unavailable)
                const current = await service.read(user.id, params.memoryId)
                if (
                    current === null ||
                    !visibleTo(apiKeyProjectIds)(current) ||
                    (body.projectId !== undefined &&
                        !allowsProject(apiKeyProjectIds, body.projectId))
                )
                    return status(404, {
                        error: {
                            code: 'memory_missing',
                            message: 'This preference was not found.',
                        },
                    })
                try {
                    return {
                        memory: json(
                            await service.update(
                                user.id,
                                params.memoryId,
                                { ...body, revision: body.revision ?? current.revision },
                                authMethod === 'user_api_key' ? 'api' : 'studio'
                            )
                        ),
                    }
                } catch (error) {
                    if (!(error instanceof AssistantMemoryError)) throw error
                    const refused = failure(error)
                    return status(refused.status, refused.body)
                }
            }
        )
        .delete(
            '/api/assistant/memories/:memoryId',
            {
                auth: true,
                params: Type.Object({ memoryId: id }),
                response: {
                    200: Type.Object({ deleted: Type.Literal(true) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: memoryError,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'deleteAssistantMemory',
                    summary: 'Delete one of the caller’s Assistant preferences',
                    description: 'Hard-deletes the preference at once; no copy is kept.',
                    tags: ['Assistant memory'],
                },
            },
            async ({ user, params, status, authMethod, apiKeyProjectIds }) => {
                if (!service) return status(503, unavailable)
                const current = await service.read(user.id, params.memoryId)
                if (current === null || !visibleTo(apiKeyProjectIds)(current))
                    return status(404, {
                        error: {
                            code: 'memory_missing',
                            message: 'This preference was not found.',
                        },
                    })
                await service.remove(
                    user.id,
                    [params.memoryId],
                    authMethod === 'user_api_key' ? 'api' : 'studio'
                )
                return { deleted: true as const }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .get(
            '/api/assistant/memory-settings',
            {
                auth: true,
                response: {
                    200: memoryStatus,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getAssistantMemorySettings',
                    summary: 'Read whether Assistant memory is on for the caller',
                    description:
                        '`enabled` is the caller’s own switch, `installation.enabled` the administrator’s; memory applies only when both are on (`active`). Both are off by default.',
                    tags: ['Assistant memory'],
                },
            },
            async ({ user, status }) => {
                if (!service) return status(503, unavailable)
                return service.status(user.id)
            }
        )
        .put(
            '/api/assistant/memory-settings',
            {
                auth: true,
                body: Type.Object({ enabled: Type.Boolean() }),
                response: {
                    200: memoryStatus,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveAssistantMemorySettings',
                    summary: 'Turn Assistant memory on or off for the caller',
                    description:
                        'Turning memory off keeps the saved preferences and stops applying them; delete them separately.',
                    tags: ['Assistant memory'],
                },
            },
            async ({ user, body, status }) => {
                if (!service) return status(503, unavailable)
                return service.setEnabled(user.id, body.enabled)
            }
        )
        .get(
            '/api/settings/assistant/memories',
            {
                auth: true,
                response: {
                    200: Type.Object({
                        total: Type.Integer({ minimum: 0 }),
                        members: Type.Array(
                            Type.Object({
                                userId: Type.String(),
                                count: Type.Integer({ minimum: 0 }),
                            })
                        ),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listAssistantMemoryCounts',
                    summary: 'Count the Assistant preferences each member saved',
                    description:
                        'Administrators see how many preferences each member saved, never their text.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                const counts = await service.counts()
                return { total: counts.total, members: [...counts.members] }
            }
        )
        .delete(
            '/api/settings/assistant/memories',
            {
                auth: true,
                query: Type.Object({
                    userId: Type.Optional(id),
                    confirm: Type.Optional(Type.Literal('true')),
                }),
                response: {
                    200: Type.Object({ deleted: Type.Integer({ minimum: 0 }) }),
                    400: memoryError,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'eraseAssistantMemories',
                    summary: "Erase one member's Assistant memory, or everyone's",
                    description:
                        'Deletes preferences and removes earlier messages from search ' +
                        'for the member specified by `userId` or every member when omitted. ' +
                        'Requires `confirm=true`.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, query, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                if (query.confirm !== 'true')
                    return status(400, {
                        error: {
                            code: 'confirmation_required',
                            message: 'Pass confirm=true to erase Assistant memory.',
                        },
                    })
                return { deleted: await service.erase(user.id, query.userId ?? null) }
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] & (typeof routeGroup2)['~Routes']
    >(routeGroup2)
}
