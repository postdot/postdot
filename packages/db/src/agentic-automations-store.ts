import { randomUUID } from 'node:crypto'

import { DomainInvariantError, requireNonBlank } from '@postdot/core'

import type { DatabaseHandle } from './client'

/**
 * Agentic automations (issue 573 step 2, migration 0094): one record per
 * automation — a trigger, a plain-language mission and the permissions the
 * owner granted at setup — plus one row per run. The grant is data on the
 * row (`allowedActions`), re-read before every run, never a coding-time
 * constant: an automation whose owner enabled `publish` may publish, and
 * removing the grant stops it on the very next run.
 *
 * Scheduled occurrences are claimed by inserting the run row first: the
 * unique index on (automation_id, scheduled_for) makes a second claim of
 * the same occurrence a no-op, so overlapping scheduler ticks never run
 * one occurrence twice.
 */

export const agenticAutomationActions = ['draft', 'schedule', 'publish', 'reply_comments'] as const
export type AgenticAutomationAction = (typeof agenticAutomationActions)[number]

export const agenticAutomationTriggerKinds = ['manual', 'schedule', 'event'] as const
export type AgenticAutomationTriggerKind = (typeof agenticAutomationTriggerKinds)[number]

/** The happenings in a project that can wake an event automation (migration 0096). */
export const agenticAutomationEventKinds = [
    'comment_received',
    'publication_failed',
    'feed_item',
] as const
export type AgenticAutomationEventKind = (typeof agenticAutomationEventKinds)[number]

export type AgenticAutomationStatus = 'active' | 'paused'

export type AgenticAutomationRunStatus =
    | 'running'
    | 'completed'
    | 'failed'
    | 'budget_exceeded'
    | 'paused'

export type AgenticAutomationTriggeredBy = 'manual' | 'schedule' | 'event'

/** The weekday-and-time schedule of one automation, in its IANA time zone. */
export interface AgenticAutomationSchedule {
    /** Weekdays (0 = Sunday … 6 = Saturday) the run may start on. */
    readonly daysOfWeek: readonly number[]
    readonly hour: number
    readonly minute: number
    readonly timeZone: string
}

export interface AgenticAutomation {
    readonly id: string
    readonly projectId: string
    readonly ownerUserId: string
    readonly name: string
    readonly instructions: string
    readonly triggerKind: AgenticAutomationTriggerKind
    readonly eventKind: AgenticAutomationEventKind | null
    readonly schedule: AgenticAutomationSchedule | null
    readonly allowedActions: readonly AgenticAutomationAction[]
    readonly channelIds: readonly string[] | null
    readonly maxActionsPerRun: number
    readonly perRunTokenCap: number | null
    readonly model: string | null
    readonly status: AgenticAutomationStatus
    readonly pausedReason: string | null
    readonly consecutiveFailures: number
    readonly nextRunAt: number | null
    readonly lastRunAt: number | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface AgenticAutomationRun {
    readonly id: string
    readonly automationId: string
    readonly projectId: string
    readonly triggeredBy: AgenticAutomationTriggeredBy
    readonly triggeredByUserId: string | null
    readonly scheduledFor: number | null
    /** Set only on event runs: which happening woke this run, and its happening identity. */
    readonly eventKind: AgenticAutomationEventKind | null
    readonly eventKey: string | null
    readonly status: AgenticAutomationRunStatus
    readonly summary: string | null
    readonly actionsTaken: readonly string[]
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
    readonly errorMessage: string | null
    readonly startedAt: number
    readonly finishedAt: number | null
}

export interface CreateAgenticAutomationInput {
    readonly projectId: string
    readonly ownerUserId: string
    readonly name: string
    readonly instructions: string
    readonly triggerKind: AgenticAutomationTriggerKind
    readonly eventKind?: AgenticAutomationEventKind | null
    readonly schedule?: AgenticAutomationSchedule | null
    readonly allowedActions?: readonly AgenticAutomationAction[]
    readonly channelIds?: readonly string[] | null
    readonly maxActionsPerRun?: number
    readonly perRunTokenCap?: number | null
    readonly model?: string | null
    readonly nextRunAt?: number | null
    readonly createdAt?: number
}

export interface UpdateAgenticAutomationInput {
    readonly name?: string
    readonly instructions?: string
    readonly triggerKind?: AgenticAutomationTriggerKind
    readonly eventKind?: AgenticAutomationEventKind | null
    readonly schedule?: AgenticAutomationSchedule | null
    readonly allowedActions?: readonly AgenticAutomationAction[]
    readonly channelIds?: readonly string[] | null
    readonly maxActionsPerRun?: number
    readonly perRunTokenCap?: number | null
    readonly model?: string | null
    readonly nextRunAt?: number | null
    readonly updatedAt?: number
}

export interface StartAutomationRunInput {
    readonly automationId: string
    readonly projectId: string
    readonly triggeredBy: AgenticAutomationTriggeredBy
    readonly triggeredByUserId?: string | null
    /** The occurrence instant for a scheduled run; null for a manual run. */
    readonly scheduledFor?: number | null
    /** The happening kind and identity for an event run; absent otherwise. */
    readonly eventKind?: AgenticAutomationEventKind | null
    readonly eventKey?: string | null
    readonly startedAt?: number
}

export interface FinishAutomationRunInput {
    readonly status: Exclude<AgenticAutomationRunStatus, 'running'>
    readonly summary?: string | null
    readonly actionsTaken?: readonly string[]
    readonly inputTokens?: number
    readonly outputTokens?: number
    readonly totalTokens?: number
    readonly errorMessage?: string | null
    readonly finishedAt?: number
    /** The automation's next scheduled instant; omitted keeps the stored one. */
    readonly nextRunAt?: number | null
}

/** Consecutive failed runs before an automation pauses itself. */
export const automationAutoPauseThreshold = 3
export const automationAutoPauseReason =
    'Paused after 3 failed runs in a row. Fix the cause, then resume it.'

interface AutomationRow {
    readonly id: string
    readonly projectId: string
    readonly ownerUserId: string
    readonly name: string
    readonly instructions: string
    readonly triggerKind: string
    readonly eventKind: string | null
    readonly scheduleJson: string | null
    readonly allowedActionsJson: string
    readonly channelIdsJson: string | null
    readonly maxActionsPerRun: number
    readonly perRunTokenCap: number | null
    readonly model: string | null
    readonly status: string
    readonly pausedReason: string | null
    readonly consecutiveFailures: number
    readonly nextRunAt: number | null
    readonly lastRunAt: number | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface RunRow {
    readonly id: string
    readonly automationId: string
    readonly projectId: string
    readonly triggeredBy: string
    readonly triggeredByUserId: string | null
    readonly scheduledFor: number | null
    readonly eventKind: string | null
    readonly eventKey: string | null
    readonly status: string
    readonly summary: string | null
    readonly actionsTakenJson: string
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
    readonly errorMessage: string | null
    readonly startedAt: number
    readonly finishedAt: number | null
}

const automationColumns = `
    id, project_id as "projectId", owner_user_id as "ownerUserId", name, instructions,
    trigger_kind as "triggerKind", event_kind as "eventKind", schedule_json as "scheduleJson",
    allowed_actions_json as "allowedActionsJson", channel_ids_json as "channelIdsJson",
    max_actions_per_run as "maxActionsPerRun", per_run_token_cap as "perRunTokenCap",
    model, status, paused_reason as "pausedReason",
    consecutive_failures as "consecutiveFailures", next_run_at as "nextRunAt",
    last_run_at as "lastRunAt", created_at as "createdAt", updated_at as "updatedAt"`

const runColumns = `
    id, automation_id as "automationId", project_id as "projectId",
    triggered_by as "triggeredBy", triggered_by_user_id as "triggeredByUserId",
    scheduled_for as "scheduledFor", event_kind as "eventKind", event_key as "eventKey",
    status, summary,
    actions_taken_json as "actionsTakenJson", input_tokens as "inputTokens",
    output_tokens as "outputTokens", total_tokens as "totalTokens",
    error_message as "errorMessage", started_at as "startedAt",
    finished_at as "finishedAt"`

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseActions(value: string | null | undefined): readonly AgenticAutomationAction[] {
    if (!value) return []
    try {
        const parsed: unknown = JSON.parse(value)
        if (!Array.isArray(parsed)) return []
        return parsed.filter(
            (item): item is AgenticAutomationAction =>
                typeof item === 'string' &&
                (agenticAutomationActions as readonly string[]).includes(item)
        )
    } catch {
        return []
    }
}

function parseChannelIds(value: string | null | undefined): readonly string[] | null {
    if (!value) return null
    try {
        const parsed: unknown = JSON.parse(value)
        if (!Array.isArray(parsed)) return null
        return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
    } catch {
        return null
    }
}

function parseSchedule(value: string | null | undefined): AgenticAutomationSchedule | null {
    if (!value) return null
    try {
        const parsed: unknown = JSON.parse(value)
        if (!isRecord(parsed)) return null
        const days = parsed.daysOfWeek
        if (
            !Array.isArray(days) ||
            days.some(day => typeof day !== 'number' || !Number.isInteger(day)) ||
            typeof parsed.hour !== 'number' ||
            typeof parsed.minute !== 'number' ||
            typeof parsed.timeZone !== 'string' ||
            parsed.timeZone.length === 0
        )
            return null
        return {
            daysOfWeek: days as readonly number[],
            hour: parsed.hour,
            minute: parsed.minute,
            timeZone: parsed.timeZone,
        }
    } catch {
        return null
    }
}

function parseStringList(value: string | null | undefined): readonly string[] {
    if (!value) return []
    try {
        const parsed: unknown = JSON.parse(value)
        if (!Array.isArray(parsed)) return []
        return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
    } catch {
        return []
    }
}

function parseEventKind(value: string | null | undefined): AgenticAutomationEventKind | null {
    return value !== null &&
        value !== undefined &&
        (agenticAutomationEventKinds as readonly string[]).includes(value)
        ? (value as AgenticAutomationEventKind)
        : null
}

function toAutomation(row: AutomationRow): AgenticAutomation {
    return {
        id: row.id,
        projectId: row.projectId,
        ownerUserId: row.ownerUserId,
        name: row.name,
        instructions: row.instructions,
        triggerKind:
            row.triggerKind === 'schedule'
                ? 'schedule'
                : row.triggerKind === 'event'
                  ? 'event'
                  : 'manual',
        eventKind: parseEventKind(row.eventKind),
        schedule: parseSchedule(row.scheduleJson),
        allowedActions: parseActions(row.allowedActionsJson),
        channelIds: parseChannelIds(row.channelIdsJson),
        maxActionsPerRun: Number(row.maxActionsPerRun),
        perRunTokenCap: row.perRunTokenCap === null ? null : Number(row.perRunTokenCap),
        model: row.model,
        status: row.status === 'paused' ? 'paused' : 'active',
        pausedReason: row.pausedReason,
        consecutiveFailures: Number(row.consecutiveFailures),
        nextRunAt: row.nextRunAt === null ? null : Number(row.nextRunAt),
        lastRunAt: row.lastRunAt === null ? null : Number(row.lastRunAt),
        createdAt: Number(row.createdAt),
        updatedAt: Number(row.updatedAt),
    }
}

function toRun(row: RunRow): AgenticAutomationRun {
    const status = row.status as AgenticAutomationRunStatus
    return {
        id: row.id,
        automationId: row.automationId,
        projectId: row.projectId,
        triggeredBy:
            row.triggeredBy === 'manual'
                ? 'manual'
                : row.triggeredBy === 'event'
                  ? 'event'
                  : 'schedule',
        triggeredByUserId: row.triggeredByUserId,
        scheduledFor: row.scheduledFor === null ? null : Number(row.scheduledFor),
        eventKind: parseEventKind(row.eventKind),
        eventKey: row.eventKey,
        status: ['running', 'completed', 'failed', 'budget_exceeded', 'paused'].includes(status)
            ? status
            : 'failed',
        summary: row.summary,
        actionsTaken: parseStringList(row.actionsTakenJson),
        inputTokens: Number(row.inputTokens),
        outputTokens: Number(row.outputTokens),
        totalTokens: Number(row.totalTokens),
        errorMessage: row.errorMessage,
        startedAt: Number(row.startedAt),
        finishedAt: row.finishedAt === null ? null : Number(row.finishedAt),
    }
}

function tokenCount(value: number | undefined): number {
    return value === undefined ? 0 : Math.max(0, Math.floor(value))
}

export function createAgenticAutomationStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number; readonly createId?: () => string } = {}
) {
    const { sql } = database
    const now = options.now ?? Date.now
    const createId = options.createId ?? randomUUID

    const listStatement = sql.statement<AutomationRow, [string]>(`
        select ${automationColumns} from agentic_automations
        where project_id = ?1 order by created_at, id
    `)
    const getStatement = sql.statement<AutomationRow, [string, string]>(`
        select ${automationColumns} from agentic_automations
        where project_id = ?1 and id = ?2
    `)
    const insertStatement = sql.statement<
        void,
        [
            string,
            string,
            string,
            string,
            string,
            string,
            string | null,
            string,
            string | null,
            number,
            number | null,
            string | null,
            number | null,
            number,
            number,
            string | null,
        ]
    >(`
        insert into agentic_automations (
            id, project_id, owner_user_id, name, instructions, trigger_kind, schedule_json,
            allowed_actions_json, channel_ids_json, max_actions_per_run, per_run_token_cap,
            model, next_run_at, created_at, updated_at, event_kind
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
    `)
    const updateStatement = sql.statement<
        { changes: number },
        [
            string,
            string,
            string,
            string | null,
            string,
            string | null,
            number,
            number | null,
            string | null,
            number | null,
            number,
            string,
            string,
            string | null,
        ]
    >(`
        update agentic_automations set
            name = ?1, instructions = ?2, trigger_kind = ?3, schedule_json = ?4,
            allowed_actions_json = ?5, channel_ids_json = ?6, max_actions_per_run = ?7,
            per_run_token_cap = ?8, model = ?9, next_run_at = ?10, updated_at = ?11,
            event_kind = ?14
        where project_id = ?12 and id = ?13
    `)
    const deleteStatement = sql.statement<{ changes: number }, [string, string]>(`
        delete from agentic_automations where project_id = ?1 and id = ?2
    `)
    const setStatusStatement = sql.statement<
        { changes: number },
        [string, string | null, number, number, string, string]
    >(`
        update agentic_automations set
            status = ?1, paused_reason = ?2, consecutive_failures = ?3, updated_at = ?4
        where project_id = ?5 and id = ?6
    `)
    const dueStatement = sql.statement<AutomationRow, [number, number]>(`
        select ${automationColumns} from agentic_automations
        where status = 'active' and trigger_kind = 'schedule'
          and next_run_at is not null and next_run_at <= ?1
        order by next_run_at, id limit ?2
    `)
    const insertRunStatement = sql.statement<
        void,
        [
            string,
            string,
            string,
            string,
            string | null,
            number | null,
            number,
            string | null,
            string | null,
        ]
    >(`
        insert into agentic_automation_runs (
            id, automation_id, project_id, triggered_by, triggered_by_user_id,
            scheduled_for, status, started_at, event_kind, event_key
        ) values (?1, ?2, ?3, ?4, ?5, ?6, 'running', ?7, ?8, ?9)
    `)
    const runByOccurrenceStatement = sql.statement<RunRow, [string, number]>(`
        select ${runColumns} from agentic_automation_runs
        where automation_id = ?1 and scheduled_for = ?2
    `)
    const runByEventStatement = sql.statement<RunRow, [string, string, string]>(`
        select ${runColumns} from agentic_automation_runs
        where automation_id = ?1 and event_kind = ?2 and event_key = ?3
    `)
    const eventAutomationsStatement = sql.statement<AutomationRow, [string, string]>(`
        select ${automationColumns} from agentic_automations
        where project_id = ?1 and status = 'active' and trigger_kind = 'event'
          and event_kind = ?2
        order by created_at, id
    `)
    const runByIdStatement = sql.statement<RunRow, [string]>(`
        select ${runColumns} from agentic_automation_runs where id = ?1
    `)
    const runningRunStatement = sql.statement<{ readonly present: number }, [string]>(`
        select exists(
            select 1 from agentic_automation_runs
            where automation_id = ?1 and status = 'running'
        ) as present
    `)
    const listRunsStatement = sql.statement<RunRow, [string, number]>(`
        select ${runColumns} from agentic_automation_runs
        where automation_id = ?1 order by started_at desc, id desc limit ?2
    `)
    const finishRunStatement = sql.statement<
        { changes: number },
        [string, string | null, string, number, number, number, string | null, number, string]
    >(`
        update agentic_automation_runs set
            status = ?1, summary = ?2, actions_taken_json = ?3, input_tokens = ?4,
            output_tokens = ?5, total_tokens = ?6, error_message = ?7, finished_at = ?8
        where id = ?9 and status = 'running'
    `)
    const settleAutomationStatement = sql.statement<
        void,
        [number, number | null, number, string, string | null, number, string]
    >(`
        update agentic_automations set
            last_run_at = ?1, next_run_at = ?2, consecutive_failures = ?3,
            status = ?4, paused_reason = ?5, updated_at = ?6
        where id = ?7
    `)

    async function readAutomation(
        projectId: string,
        id: string
    ): Promise<AgenticAutomation | null> {
        const row = await getStatement.get(projectId, id)
        return row === null ? null : toAutomation(row)
    }

    async function readRun(id: string): Promise<AgenticAutomationRun | null> {
        const row = await runByIdStatement.get(id)
        return row === null ? null : toRun(row)
    }

    async function hasRunningRun(automationId: string): Promise<boolean> {
        const row = await runningRunStatement.get(automationId)
        return row !== null && Number(row.present) > 0
    }

    return {
        /** Every automation of one project, oldest first. */
        async listProjectAutomations(projectId: string): Promise<readonly AgenticAutomation[]> {
            return (await listStatement.all(projectId)).map(toAutomation)
        },

        /** One automation of one project; another project's row reads as absent. */
        async getAutomation(
            projectId: string,
            automationId: string
        ): Promise<AgenticAutomation | null> {
            return readAutomation(projectId, automationId)
        },

        /** Creates an active automation and returns the stored record. */
        async createAutomation(input: CreateAgenticAutomationInput): Promise<AgenticAutomation> {
            const schedule = input.schedule ?? null
            const eventKind = input.eventKind ?? null
            if (input.triggerKind === 'schedule' && schedule === null)
                throw new DomainInvariantError(
                    'invalid_input',
                    'A scheduled automation needs a schedule'
                )
            if (input.triggerKind === 'event' && eventKind === null)
                throw new DomainInvariantError(
                    'invalid_input',
                    'An event automation needs an event kind'
                )
            if (input.triggerKind !== 'event' && eventKind !== null)
                throw new DomainInvariantError(
                    'invalid_input',
                    'Only an event automation carries an event kind'
                )
            const at = input.createdAt ?? now()
            const id = createId()
            await insertStatement.run(
                id,
                input.projectId,
                input.ownerUserId,
                requireNonBlank(input.name, 'name'),
                requireNonBlank(input.instructions, 'instructions'),
                input.triggerKind,
                schedule === null ? null : JSON.stringify(schedule),
                JSON.stringify([...(input.allowedActions ?? [])]),
                input.channelIds === undefined || input.channelIds === null
                    ? null
                    : JSON.stringify([...input.channelIds]),
                input.maxActionsPerRun ?? 5,
                input.perRunTokenCap ?? null,
                input.model ?? null,
                input.nextRunAt ?? null,
                at,
                at,
                eventKind
            )
            const created = await readAutomation(input.projectId, id)
            if (created === null) throw new Error('automation row vanished after its insert')
            return created
        },

        /**
         * Merges a patch into one automation; omitted fields keep their values.
         * `nextRunAt` omitted keeps the stored instant, null clears it.
         */
        async updateAutomation(
            projectId: string,
            automationId: string,
            patch: UpdateAgenticAutomationInput
        ): Promise<AgenticAutomation | null> {
            const current = await readAutomation(projectId, automationId)
            if (current === null) return null
            const triggerKind = patch.triggerKind ?? current.triggerKind
            const schedule = patch.schedule === undefined ? current.schedule : patch.schedule
            const eventKind = patch.eventKind === undefined ? current.eventKind : patch.eventKind
            if (triggerKind === 'schedule' && schedule === null)
                throw new DomainInvariantError(
                    'invalid_input',
                    'A scheduled automation needs a schedule'
                )
            if (triggerKind === 'event' && eventKind === null)
                throw new DomainInvariantError(
                    'invalid_input',
                    'An event automation needs an event kind'
                )
            if (triggerKind !== 'event' && eventKind !== null)
                throw new DomainInvariantError(
                    'invalid_input',
                    'Only an event automation carries an event kind'
                )
            await updateStatement.run(
                requireNonBlank(patch.name ?? current.name, 'name'),
                requireNonBlank(patch.instructions ?? current.instructions, 'instructions'),
                triggerKind,
                schedule === null ? null : JSON.stringify(schedule),
                JSON.stringify([
                    ...(patch.allowedActions === undefined
                        ? current.allowedActions
                        : patch.allowedActions),
                ]),
                patch.channelIds === undefined
                    ? current.channelIds === null
                        ? null
                        : JSON.stringify([...current.channelIds])
                    : patch.channelIds === null
                      ? null
                      : JSON.stringify([...patch.channelIds]),
                patch.maxActionsPerRun ?? current.maxActionsPerRun,
                patch.perRunTokenCap === undefined ? current.perRunTokenCap : patch.perRunTokenCap,
                patch.model === undefined ? current.model : patch.model,
                patch.nextRunAt === undefined ? current.nextRunAt : patch.nextRunAt,
                patch.updatedAt ?? now(),
                projectId,
                automationId,
                eventKind
            )
            return readAutomation(projectId, automationId)
        },

        /** Deletes one automation and its run history; false when it was absent. */
        async deleteAutomation(projectId: string, automationId: string): Promise<boolean> {
            const result = await deleteStatement.run(projectId, automationId)
            return result.changes > 0
        },

        /**
         * Pauses or resumes one automation. Resuming clears the pause reason
         * and the consecutive-failure counter, so a resumed automation gets
         * a fresh run of attempts.
         */
        async setAutomationStatus(
            projectId: string,
            automationId: string,
            status: AgenticAutomationStatus,
            pausedReason: string | null,
            at?: number
        ): Promise<AgenticAutomation | null> {
            const current = await readAutomation(projectId, automationId)
            if (current === null) return null
            await setStatusStatement.run(
                status,
                status === 'paused' ? pausedReason : null,
                status === 'active' ? 0 : current.consecutiveFailures,
                at ?? now(),
                projectId,
                automationId
            )
            return readAutomation(projectId, automationId)
        },

        /** Active scheduled automations whose next instant has arrived. */
        async listDueAutomations(at: number, limit = 20): Promise<readonly AgenticAutomation[]> {
            return (await dueStatement.all(at, limit)).map(toAutomation)
        },

        /** The due list the scheduler claims from; see `listDueAutomations`. */
        async claimDueAutomations(at: number, limit = 20): Promise<readonly AgenticAutomation[]> {
            return this.listDueAutomations(at, limit)
        },

        /** Active event automations of one project listening for one happening. */
        async listActiveEventAutomations(
            projectId: string,
            eventKind: AgenticAutomationEventKind
        ): Promise<readonly AgenticAutomation[]> {
            return (await eventAutomationsStatement.all(projectId, eventKind)).map(toAutomation)
        },

        /**
         * Claims one run by inserting its row as `running`. For a scheduled
         * occurrence the unique index admits one claim: a second claim of
         * the same (automation, scheduledFor) returns null instead of a
         * second run. A manual run carries no occurrence, so it is refused
         * (null) while this automation already has a run in progress —
         * overlapping manual runs must not multiply the per-run action cap.
         */
        async startAutomationRun(
            input: StartAutomationRunInput
        ): Promise<AgenticAutomationRun | null> {
            const scheduledFor = input.scheduledFor ?? null
            const eventKind = input.eventKind ?? null
            const eventKey = input.eventKey ?? null
            if (scheduledFor !== null) {
                const existing = await runByOccurrenceStatement.get(
                    input.automationId,
                    scheduledFor
                )
                if (existing !== null) return null
            }
            if (eventKind !== null && eventKey !== null) {
                const existing = await runByEventStatement.get(
                    input.automationId,
                    eventKind,
                    eventKey
                )
                if (existing !== null) return null
            }
            // Manual runs carry no occurrence, so they are refused while one
            // is in progress. Event runs carry their happening identity instead: two
            // distinct happenings may each claim a run, the same happening
            // never claims twice.
            if (
                scheduledFor === null &&
                eventKey === null &&
                (await hasRunningRun(input.automationId))
            )
                return null
            const id = createId()
            try {
                await insertRunStatement.run(
                    id,
                    input.automationId,
                    input.projectId,
                    input.triggeredBy,
                    input.triggeredByUserId ?? null,
                    scheduledFor,
                    input.startedAt ?? now(),
                    eventKind,
                    eventKey
                )
            } catch (error) {
                if (scheduledFor !== null) {
                    const existing = await runByOccurrenceStatement.get(
                        input.automationId,
                        scheduledFor
                    )
                    if (existing !== null) return null
                }
                if (eventKind !== null && eventKey !== null) {
                    const existing = await runByEventStatement.get(
                        input.automationId,
                        eventKind,
                        eventKey
                    )
                    if (existing !== null) return null
                }
                throw error
            }
            return readRun(id)
        },

        /** One run by id, or null when absent. */
        async getAutomationRun(runId: string): Promise<AgenticAutomationRun | null> {
            return readRun(runId)
        },

        /** Whether this automation already has a run in progress. */
        async hasRunningAutomationRun(automationId: string): Promise<boolean> {
            return hasRunningRun(automationId)
        },

        /** One automation's runs, newest first. */
        async listAutomationRuns(
            automationId: string,
            limit = 20
        ): Promise<readonly AgenticAutomationRun[]> {
            return (await listRunsStatement.all(automationId, limit)).map(toRun)
        },

        /**
         * Settles a running run and its automation in one transaction: the
         * run's outcome and token counts, the automation's last-run instant
         * and (when given) its next scheduled instant, and the failure
         * counter — a failed run increments it and pauses the automation at
         * the threshold, a completed run resets it, and blocked outcomes
         * (budget, paused) leave it unchanged because they are not the
         * agent's fault. Returns both rows, or null when the run is absent
         * or already settled.
         */
        async finishAutomationRun(
            runId: string,
            input: FinishAutomationRunInput
        ): Promise<{
            readonly run: AgenticAutomationRun
            readonly automation: AgenticAutomation
        } | null> {
            const finishedAt = input.finishedAt ?? now()
            return database.sql.transaction(async () => {
                const settled = await finishRunStatement.run(
                    input.status,
                    input.summary ?? null,
                    JSON.stringify([...(input.actionsTaken ?? [])]),
                    tokenCount(input.inputTokens),
                    tokenCount(input.outputTokens),
                    tokenCount(input.totalTokens),
                    input.errorMessage ?? null,
                    finishedAt,
                    runId
                )
                if (settled.changes === 0) return null
                const run = await readRun(runId)
                if (run === null) return null
                const current = await readAutomation(run.projectId, run.automationId)
                if (current === null) return null
                let failures = current.consecutiveFailures
                let status = current.status
                let pausedReason = current.pausedReason
                if (input.status === 'failed') {
                    failures += 1
                    if (failures >= automationAutoPauseThreshold && status === 'active') {
                        status = 'paused'
                        pausedReason = automationAutoPauseReason
                    }
                } else if (input.status === 'completed') {
                    failures = 0
                }
                await settleAutomationStatement.run(
                    finishedAt,
                    input.nextRunAt === undefined ? current.nextRunAt : input.nextRunAt,
                    failures,
                    status,
                    status === 'paused' ? pausedReason : null,
                    finishedAt,
                    current.id
                )
                const automation = await readAutomation(run.projectId, run.automationId)
                if (automation === null) return null
                return { run, automation }
            })
        },
    }
}

export type AgenticAutomationStore = ReturnType<typeof createAgenticAutomationStore>
