import {
    agenticAutomationActions,
    agenticAutomationEventKinds,
    agenticAutomationTriggerKinds,
    type AccessStore,
    type AgenticAutomation,
    type AgenticAutomationEventKind,
    type AgenticAutomationRun,
    type AgenticAutomationSchedule,
    type AgenticAutomationStore,
    type AgenticAutomationTriggerKind,
} from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import {
    AutomationAlreadyRunningError,
    AutomationNotActiveError,
    AutomationNotFoundError,
    type AutomationRunOutcome,
} from './automation-runtime'
import {
    AutomationScheduleError,
    nextAutomationRunAt,
    validateAutomationSchedule,
} from './automation-schedule'

/**
 * Agentic automations for one project (issue 573 step 2): a trigger, a
 * plain-language mission and the permissions its owner granted at setup.
 *
 * Reading needs any project role (installation administrators read too);
 * creating, editing, deleting and running need the editor role, because a
 * run acts as its owner — including publishing directly when the owner
 * granted `publish` on that automation. The next scheduled instant is
 * computed here from the stored schedule; the store never invents one.
 * "Run now" goes through the automation runner, which re-reads the grant,
 * honours the kill switch and budgets, and answers 429 when a run is
 * refused before any model spend.
 */

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const nullableText = Type.Union([Type.String(), Type.Null()])
const nullableTime = Type.Union([Type.Integer(), Type.Null()])

const scheduleSchema = Type.Object(
    {
        daysOfWeek: Type.Array(Type.Integer({ minimum: 0, maximum: 6 }), {
            minItems: 1,
            maxItems: 7,
        }),
        hour: Type.Integer({ minimum: 0, maximum: 23 }),
        minute: Type.Integer({ minimum: 0, maximum: 59 }),
        timeZone: Type.String({ minLength: 1, maxLength: 100 }),
    },
    { additionalProperties: false }
)

const automationSchema = Type.Object({
    id,
    projectId: id,
    ownerUserId: id,
    name: Type.String({ minLength: 1, maxLength: 200 }),
    instructions: Type.String({ minLength: 1, maxLength: 8000 }),
    triggerKind: Type.Enum(agenticAutomationTriggerKinds),
    eventKind: Type.Union([Type.Enum(agenticAutomationEventKinds), Type.Null()]),
    schedule: Type.Union([scheduleSchema, Type.Null()]),
    allowedActions: Type.Array(Type.Enum(agenticAutomationActions)),
    channelIds: Type.Union([Type.Array(id), Type.Null()]),
    maxActionsPerRun: Type.Integer({ minimum: 1, maximum: 1000 }),
    perRunTokenCap: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    model: nullableText,
    status: Type.Enum(['active', 'paused'] as const),
    pausedReason: nullableText,
    consecutiveFailures: Type.Integer({ minimum: 0 }),
    nextRunAt: nullableTime,
    lastRunAt: nullableTime,
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})

const runSchema = Type.Object({
    id,
    automationId: id,
    projectId: id,
    triggeredBy: Type.Enum(['manual', 'schedule', 'event'] as const),
    triggeredByUserId: nullableText,
    scheduledFor: nullableTime,
    eventKind: Type.Union([Type.Enum(agenticAutomationEventKinds), Type.Null()]),
    eventKey: nullableText,
    status: Type.Enum(['running', 'completed', 'failed', 'budget_exceeded', 'paused'] as const),
    summary: nullableText,
    actionsTaken: Type.Array(Type.String()),
    inputTokens: Type.Integer({ minimum: 0 }),
    outputTokens: Type.Integer({ minimum: 0 }),
    totalTokens: Type.Integer({ minimum: 0 }),
    errorMessage: nullableText,
    startedAt: Type.Integer(),
    finishedAt: nullableTime,
})

const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
}

const projectNotFound = { error: { code: 'not_found', message: 'Project not found' } }
const automationNotFound = { error: { code: 'not_found', message: 'Automation not found' } }
const editorRequired = {
    error: { code: 'forbidden', message: 'Ask a project editor to manage automations.' },
}
const runsUnavailable = {
    error: {
        code: 'unavailable',
        message: 'Automation runs are unavailable on this installation.',
    },
}

function presentAutomation(automation: AgenticAutomation) {
    return {
        ...automation,
        schedule:
            automation.schedule === null
                ? null
                : { ...automation.schedule, daysOfWeek: [...automation.schedule.daysOfWeek] },
        allowedActions: [...automation.allowedActions],
        channelIds: automation.channelIds === null ? null : [...automation.channelIds],
    }
}

function presentRun(run: AgenticAutomationRun) {
    return { ...run, actionsTaken: [...run.actionsTaken] }
}

function schedulesEqual(
    a: AgenticAutomationSchedule | null,
    b: AgenticAutomationSchedule | null
): boolean {
    if (a === null || b === null) return a === b
    if (a.hour !== b.hour || a.minute !== b.minute || a.timeZone !== b.timeZone) return false
    const aDays = [...a.daysOfWeek].sort((x, y) => x - y)
    const bDays = [...b.daysOfWeek].sort((x, y) => x - y)
    return aDays.length === bDays.length && aDays.every((day, index) => day === bDays[index])
}

export interface AutomationRoutesOptions {
    readonly store: AgenticAutomationStore
    readonly access: AccessStore
    /** "Run now" through the runner; absent answers 503 from the run route. */
    readonly runNow?: (input: {
        readonly projectId: string
        readonly automationId: string
        readonly triggeredByUserId: string
    }) => Promise<AutomationRunOutcome>
    readonly now?: () => number
    /** The project's channel ids for a caller, or null when it cannot be read. */
    readonly listChannelIds?: (
        projectId: string,
        userId: string
    ) => Promise<readonly string[] | null>
}

export function registerAutomationRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: AutomationRoutesOptions
) {
    const now = options.now ?? Date.now
    const { store, access } = options

    async function canRead(userId: string, projectId: string): Promise<boolean> {
        return (
            (await access.canAccessProject(projectId, userId, 'viewer')) ||
            (await access.isInstanceAdmin(userId))
        )
    }

    async function canWrite(userId: string, projectId: string): Promise<boolean> {
        return access.canAccessProject(projectId, userId, 'editor')
    }

    /** Validates the effective trigger shape; returns its error message or null. */
    function triggerProblem(
        triggerKind: AgenticAutomationTriggerKind,
        schedule: AgenticAutomationSchedule | null,
        eventKind: AgenticAutomationEventKind | null
    ): string | null {
        if (triggerKind === 'schedule' && schedule === null)
            return 'Choose when this automation runs: at least one day, a time and a time zone.'
        if (triggerKind !== 'schedule' && schedule !== null)
            return 'Only a scheduled automation takes a schedule. Switch it to scheduled first.'
        if (triggerKind === 'event' && eventKind === null)
            return 'Choose which event this automation listens for.'
        if (triggerKind !== 'event' && eventKind !== null)
            return 'Only an event automation listens for an event. Switch it to an event trigger first.'
        return null
    }

    async function checkedChannels(
        userId: string,
        projectId: string,
        channelIds: readonly string[] | null | undefined
    ): Promise<string | null> {
        if (channelIds === undefined || channelIds === null) return null
        if (options.listChannelIds === undefined) return null
        const available = await options.listChannelIds(projectId, userId)
        // Fail closed: an unreadable channel list must not wave through
        // channel ids nobody verified belong to this project.
        if (available === null)
            return channelIds.length > 0 ? 'Choose channels of this project.' : null
        const allowed = new Set(available)
        return channelIds.some(channelId => !allowed.has(channelId))
            ? 'Choose channels of this project.'
            : null
    }

    const basePath = '/api/projects/:projectId/automations'
    return app
        .get(
            basePath,
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                response: {
                    200: Type.Object({
                        automations: Type.Array(automationSchema),
                        canManage: Type.Boolean(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listProjectAutomations',
                    summary: 'List a project’s agentic automations',
                    description:
                        'Each automation carries its trigger, its plain-language instructions and the actions its owner granted at setup. `publish` in allowedActions means the automation may publish directly in its channel scope; the grant is re-read from this record before every run.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await canRead(user.id, params.projectId))) return status(404, projectNotFound)
                const automations = await store.listProjectAutomations(params.projectId)
                return {
                    automations: automations.map(presentAutomation),
                    canManage: await canWrite(user.id, params.projectId),
                }
            }
        )
        .post(
            basePath,
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                body: Type.Object(
                    {
                        name: Type.String({ minLength: 1, maxLength: 200 }),
                        instructions: Type.String({ minLength: 1, maxLength: 8000 }),
                        triggerKind: Type.Enum(agenticAutomationTriggerKinds),
                        eventKind: Type.Optional(
                            Type.Union([Type.Enum(agenticAutomationEventKinds), Type.Null()])
                        ),
                        schedule: Type.Optional(Type.Union([scheduleSchema, Type.Null()])),
                        allowedActions: Type.Optional(
                            Type.Array(Type.Enum(agenticAutomationActions))
                        ),
                        channelIds: Type.Optional(
                            Type.Union([Type.Array(id, { maxItems: 100 }), Type.Null()])
                        ),
                        maxActionsPerRun: Type.Optional(
                            Type.Integer({ minimum: 1, maximum: 1000 })
                        ),
                        perRunTokenCap: Type.Optional(
                            Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])
                        ),
                        model: Type.Optional(nullableText),
                    },
                    { additionalProperties: false }
                ),
                response: { 201: automationSchema, ...errors },
                detail: {
                    operationId: 'createProjectAutomation',
                    summary: 'Create an agentic automation for a project',
                    description:
                        'The creator owns the automation: runs charge their budget and act with their project role. allowedActions is the setup grant (draft, schedule, publish, reply_comments); publish is included only when the owner chose autonomous publishing for this automation. A schedule needs daysOfWeek, hour, minute and an IANA timeZone; its nextRunAt is computed at creation. An event trigger (triggerKind event) needs eventKind: comment_received, publication_failed or feed_item, and takes no schedule.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                if (!(await canRead(user.id, params.projectId))) return status(404, projectNotFound)
                if (!(await canWrite(user.id, params.projectId))) return status(403, editorRequired)
                let schedule: AgenticAutomationSchedule | null = null
                try {
                    schedule =
                        body.schedule === undefined || body.schedule === null
                            ? null
                            : validateAutomationSchedule(body.schedule)
                } catch (error) {
                    if (!(error instanceof AutomationScheduleError)) throw error
                    return status(400, {
                        error: { code: 'invalid_schedule', message: error.message },
                    })
                }
                const eventKind = body.eventKind ?? null
                const problem = triggerProblem(body.triggerKind, schedule, eventKind)
                if (problem !== null)
                    return status(400, {
                        error: {
                            code:
                                body.triggerKind === 'event' || eventKind !== null
                                    ? 'invalid_trigger'
                                    : 'invalid_schedule',
                            message: problem,
                        },
                    })
                const channelIds =
                    body.channelIds === undefined || body.channelIds === null
                        ? null
                        : [...new Set(body.channelIds)]
                const channelProblem = await checkedChannels(user.id, params.projectId, channelIds)
                if (channelProblem !== null)
                    return status(400, {
                        error: { code: 'invalid_channel', message: channelProblem },
                    })
                const created = await store.createAutomation({
                    projectId: params.projectId,
                    ownerUserId: user.id,
                    name: body.name,
                    instructions: body.instructions,
                    triggerKind: body.triggerKind,
                    eventKind,
                    schedule,
                    allowedActions:
                        body.allowedActions === undefined ? [] : [...new Set(body.allowedActions)],
                    channelIds,
                    ...(body.maxActionsPerRun === undefined
                        ? {}
                        : { maxActionsPerRun: body.maxActionsPerRun }),
                    perRunTokenCap: body.perRunTokenCap ?? null,
                    model: body.model ?? null,
                    nextRunAt: schedule === null ? null : nextAutomationRunAt(schedule, now()),
                })
                return status(201, presentAutomation(created))
            }
        )
        .get(
            `${basePath}/:automationId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, automationId: id }),
                response: { 200: automationSchema, ...errors },
                detail: {
                    operationId: 'getProjectAutomation',
                    summary: 'Read one agentic automation',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await canRead(user.id, params.projectId))) return status(404, projectNotFound)
                const automation = await store.getAutomation(params.projectId, params.automationId)
                if (automation === null) return status(404, automationNotFound)
                return presentAutomation(automation)
            }
        )
        .patch(
            `${basePath}/:automationId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, automationId: id }),
                body: Type.Object(
                    {
                        name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                        instructions: Type.Optional(Type.String({ minLength: 1, maxLength: 8000 })),
                        triggerKind: Type.Optional(Type.Enum(agenticAutomationTriggerKinds)),
                        eventKind: Type.Optional(
                            Type.Union([Type.Enum(agenticAutomationEventKinds), Type.Null()])
                        ),
                        schedule: Type.Optional(Type.Union([scheduleSchema, Type.Null()])),
                        allowedActions: Type.Optional(
                            Type.Array(Type.Enum(agenticAutomationActions))
                        ),
                        channelIds: Type.Optional(
                            Type.Union([Type.Array(id, { maxItems: 100 }), Type.Null()])
                        ),
                        maxActionsPerRun: Type.Optional(
                            Type.Integer({ minimum: 1, maximum: 1000 })
                        ),
                        perRunTokenCap: Type.Optional(
                            Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])
                        ),
                        model: Type.Optional(nullableText),
                        status: Type.Optional(Type.Enum(['active', 'paused'] as const)),
                        pausedReason: Type.Optional(nullableText),
                    },
                    { additionalProperties: false }
                ),
                response: { 200: automationSchema, ...errors },
                detail: {
                    operationId: 'updateProjectAutomation',
                    summary: 'Edit an agentic automation, its grant or its pause state',
                    description:
                        'Omitted fields keep their values. Removing `publish` from allowedActions takes effect on the very next run, including a run already scheduled. Setting status to paused stops future runs; active resumes and clears the failure counter.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                if (!(await canRead(user.id, params.projectId))) return status(404, projectNotFound)
                if (!(await canWrite(user.id, params.projectId))) return status(403, editorRequired)
                const current = await store.getAutomation(params.projectId, params.automationId)
                if (current === null) return status(404, automationNotFound)

                const triggerKind = body.triggerKind ?? current.triggerKind
                let schedule: AgenticAutomationSchedule | null
                try {
                    schedule =
                        body.schedule === undefined
                            ? current.schedule
                            : body.schedule === null
                              ? null
                              : validateAutomationSchedule(body.schedule)
                } catch (error) {
                    if (!(error instanceof AutomationScheduleError)) throw error
                    return status(400, {
                        error: { code: 'invalid_schedule', message: error.message },
                    })
                }
                if (triggerKind !== 'schedule') schedule = null
                const eventKind =
                    body.eventKind === undefined
                        ? triggerKind === 'event'
                            ? current.eventKind
                            : null
                        : body.eventKind
                const problem = triggerProblem(triggerKind, schedule, eventKind)
                if (problem !== null)
                    return status(400, {
                        error: {
                            code:
                                triggerKind === 'event' || eventKind !== null
                                    ? 'invalid_trigger'
                                    : 'invalid_schedule',
                            message: problem,
                        },
                    })
                const channelProblem = await checkedChannels(
                    user.id,
                    params.projectId,
                    body.channelIds
                )
                if (channelProblem !== null)
                    return status(400, {
                        error: { code: 'invalid_channel', message: channelProblem },
                    })

                // Recompute only when the trigger or the schedule values
                // actually changed (or there is no stored instant to keep):
                // echoing the same schedule must not skip a missed due run.
                const triggerChanged =
                    body.triggerKind !== undefined && body.triggerKind !== current.triggerKind
                const scheduleChanged = !schedulesEqual(schedule, current.schedule)
                const recomputeNext =
                    schedule !== null &&
                    (triggerChanged || scheduleChanged || current.nextRunAt === null)
                const updated = await store.updateAutomation(
                    params.projectId,
                    params.automationId,
                    {
                        ...(body.name === undefined ? {} : { name: body.name }),
                        ...(body.instructions === undefined
                            ? {}
                            : { instructions: body.instructions }),
                        ...(body.triggerKind === undefined
                            ? {}
                            : { triggerKind: body.triggerKind }),
                        ...(body.eventKind === undefined && body.triggerKind === undefined
                            ? {}
                            : { eventKind }),
                        ...(body.schedule === undefined && body.triggerKind === undefined
                            ? {}
                            : { schedule }),
                        ...(body.allowedActions === undefined
                            ? {}
                            : { allowedActions: [...new Set(body.allowedActions)] }),
                        ...(body.channelIds === undefined
                            ? {}
                            : {
                                  channelIds:
                                      body.channelIds === null
                                          ? null
                                          : [...new Set(body.channelIds)],
                              }),
                        ...(body.maxActionsPerRun === undefined
                            ? {}
                            : { maxActionsPerRun: body.maxActionsPerRun }),
                        ...(body.perRunTokenCap === undefined
                            ? {}
                            : { perRunTokenCap: body.perRunTokenCap }),
                        ...(body.model === undefined ? {} : { model: body.model }),
                        ...(triggerKind !== 'schedule'
                            ? { nextRunAt: null }
                            : recomputeNext && schedule !== null
                              ? { nextRunAt: nextAutomationRunAt(schedule, now()) }
                              : {}),
                        updatedAt: now(),
                    }
                )
                if (updated === null) return status(404, automationNotFound)
                if (body.status !== undefined) {
                    const settled = await store.setAutomationStatus(
                        params.projectId,
                        params.automationId,
                        body.status,
                        body.status === 'paused'
                            ? (body.pausedReason ?? updated.pausedReason ?? 'Paused by hand.')
                            : null,
                        now()
                    )
                    if (settled !== null) return presentAutomation(settled)
                }
                return presentAutomation(updated)
            }
        )
        .delete(
            `${basePath}/:automationId`,
            {
                auth: true,
                params: Type.Object({ projectId: id, automationId: id }),
                response: {
                    200: Type.Object({ deleted: Type.Literal(true) }),
                    ...errors,
                },
                detail: {
                    operationId: 'deleteProjectAutomation',
                    summary: 'Delete an agentic automation and its run history',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await canRead(user.id, params.projectId))) return status(404, projectNotFound)
                if (!(await canWrite(user.id, params.projectId))) return status(403, editorRequired)
                const removed = await store.deleteAutomation(params.projectId, params.automationId)
                if (!removed) return status(404, automationNotFound)
                return { deleted: true as const }
            }
        )
        .post(
            `${basePath}/:automationId/run`,
            {
                auth: true,
                params: Type.Object({ projectId: id, automationId: id }),
                response: {
                    200: runSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    429: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'runProjectAutomation',
                    summary: 'Run an agentic automation now',
                    description:
                        'Starts one run with the stored grant, honouring the automations kill switch and the assistant budgets. A refused run (kill switch or spent budget) answers 429 and is recorded in the run history without any model spend. A paused automation answers 409 until it is resumed, and an automation with a run already in progress answers 409 instead of starting a second overlapping run.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await canRead(user.id, params.projectId))) return status(404, projectNotFound)
                if (!(await canWrite(user.id, params.projectId))) return status(403, editorRequired)
                if (options.runNow === undefined) return status(503, runsUnavailable)
                try {
                    const outcome = await options.runNow({
                        projectId: params.projectId,
                        automationId: params.automationId,
                        triggeredByUserId: user.id,
                    })
                    if (outcome.blocked !== undefined)
                        return status(429, {
                            error: {
                                code: outcome.blocked,
                                message:
                                    outcome.run.errorMessage ?? 'This automation run was refused.',
                            },
                        })
                    return presentRun(outcome.run)
                } catch (error) {
                    if (error instanceof AutomationNotFoundError)
                        return status(404, automationNotFound)
                    if (error instanceof AutomationNotActiveError)
                        return status(409, {
                            error: { code: 'automation_paused', message: error.message },
                        })
                    if (error instanceof AutomationAlreadyRunningError)
                        return status(409, {
                            error: { code: 'automation_already_running', message: error.message },
                        })
                    throw error
                }
            }
        )
        .get(
            `${basePath}/:automationId/runs`,
            {
                auth: true,
                params: Type.Object({ projectId: id, automationId: id }),
                query: Type.Object({
                    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
                }),
                response: {
                    200: Type.Object({ runs: Type.Array(runSchema) }),
                    ...errors,
                },
                detail: {
                    operationId: 'listProjectAutomationRuns',
                    summary: 'Read an automation’s run history, newest first',
                    description:
                        'Each run carries its trigger, its settled status, the summary the agent ended with, the actions it took and the tokens it used. Refused runs (budget or kill switch) appear here too, so a silent refusal is visible.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, query, status }) => {
                if (!(await canRead(user.id, params.projectId))) return status(404, projectNotFound)
                const automation = await store.getAutomation(params.projectId, params.automationId)
                if (automation === null) return status(404, automationNotFound)
                const runs = await store.listAutomationRuns(params.automationId, query.limit ?? 20)
                return { runs: runs.map(presentRun) }
            }
        )
}
