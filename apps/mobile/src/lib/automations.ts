import type { PostdotClient } from '@postdot/client'

import { MobileApiError, parseApiError, sharedJson, type SharedConnection } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

export type AutomationAction = 'draft' | 'schedule' | 'publish' | 'reply_comments'
export type AutomationEvent = 'comment_received' | 'publication_failed' | 'feed_item'
export type AutomationTrigger = 'manual' | 'schedule' | 'event'

export interface AutomationSchedule {
    /** 0 is Sunday. */
    readonly daysOfWeek: readonly number[]
    readonly hour: number
    readonly minute: number
    readonly timeZone: string
}

/** What a person decides about an automation. */
export interface AutomationPlan {
    readonly name: string
    readonly instructions: string
    readonly triggerKind: AutomationTrigger
    readonly eventKind: AutomationEvent | null
    readonly schedule: AutomationSchedule | null
    readonly allowedActions: readonly AutomationAction[]
    /** Null is every channel of the project. */
    readonly channelIds: readonly string[] | null
    readonly maxActionsPerRun: number
    readonly perRunTokenCap: number | null
}

export interface Automation extends AutomationPlan {
    readonly id: string
    readonly status: 'active' | 'paused'
    readonly pausedReason: string | null
    readonly nextRunAt: number | null
    readonly lastRunAt: number | null
}

export type RunStatus = 'running' | 'completed' | 'failed' | 'budget_exceeded' | 'paused'

export interface AutomationRun {
    readonly id: string
    readonly triggeredBy: 'manual' | 'schedule' | 'event'
    readonly status: RunStatus
    readonly summary: string | null
    readonly actionsTaken: readonly string[]
    readonly errorMessage: string | null
    readonly startedAt: number
}

/** In the order they are read: publishing without review comes last. */
export const automationActions: readonly (readonly [AutomationAction, StudioMessageKey])[] = [
    ['draft', studioKey('automations_action_draft_label')],
    ['reply_comments', studioKey('automations_action_reply_label')],
    ['schedule', studioKey('automations_action_schedule_label')],
    ['publish', studioKey('automations_action_publish_label')],
]

export const automationEvents: readonly (readonly [AutomationEvent, StudioMessageKey])[] = [
    ['comment_received', studioKey('automations_event_comment_label')],
    ['publication_failed', studioKey('automations_event_publication_failed_label')],
    ['feed_item', studioKey('automations_event_feed_item_label')],
]

export const runWords: Readonly<Record<RunStatus, StudioMessageKey>> = {
    running: studioKey('automations_run_running_label'),
    completed: studioKey('automations_run_completed_label'),
    failed: studioKey('automations_run_failed_label'),
    budget_exceeded: studioKey('automations_run_budget_label'),
    paused: studioKey('automations_run_paused_label'),
}

export const newPlan = (timeZone: string): AutomationPlan => ({
    name: '',
    instructions: '',
    triggerKind: 'manual',
    eventKind: null,
    schedule: { daysOfWeek: [], hour: 9, minute: 0, timeZone },
    // Nothing is granted before the person grants it.
    allowedActions: [],
    channelIds: null,
    maxActionsPerRun: 5,
    perRunTokenCap: null,
})

/** The first thing missing from a plan, or null when it can be saved. */
export function planProblem(plan: AutomationPlan): StudioMessageKey | null {
    if (plan.name.trim() === '') return studioKey('common_name_required')
    if (plan.instructions.trim() === '') return studioKey('automations_mission_required_message')
    if (plan.triggerKind === 'schedule' && (plan.schedule?.daysOfWeek.length ?? 0) === 0)
        return studioKey('automations_days_required_message')
    if (plan.triggerKind === 'event' && plan.eventKind === null)
        return studioKey('automations_event_required_message')
    if (plan.maxActionsPerRun < 1 || plan.maxActionsPerRun > 1_000)
        return studioKey('automations_max_actions_invalid_message')
    return null
}

/** The plan as it is sent: only the trigger that was chosen keeps its details. */
export function settledPlan(plan: AutomationPlan): AutomationPlan {
    return {
        name: plan.name.trim(),
        instructions: plan.instructions.trim(),
        triggerKind: plan.triggerKind,
        eventKind: plan.triggerKind === 'event' ? plan.eventKind : null,
        schedule: plan.triggerKind === 'schedule' ? plan.schedule : null,
        allowedActions: plan.allowedActions,
        channelIds: plan.channelIds,
        maxActionsPerRun: plan.maxActionsPerRun,
        perRunTokenCap: plan.perRunTokenCap,
    }
}

/** Why a run did not start, or null when the server did not say. */
export function runRefusal(error: unknown): StudioMessageKey | null {
    if (!(error instanceof MobileApiError)) return null
    if (error.code === 'budget_exceeded') return studioKey('automations_run_budget_message')
    if (error.status === 409 || /^automations?_paused$/u.test(error.code))
        return studioKey('automations_run_paused_message')
    return error.status === 429 ? studioKey('automations_run_refused_message') : null
}

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

interface AutomationRoutes {
    (args: { readonly automationId: string }): {
        patch(
            body: Partial<AutomationPlan> & { readonly status?: 'active' | 'paused' }
        ): Promise<Answer<unknown>>
        delete(): Promise<Answer<unknown>>
        readonly runs: {
            get(options: {
                readonly query: { readonly limit: number }
            }): Promise<Answer<{ readonly runs: readonly AutomationRun[] }>>
        }
    }
    get(): Promise<
        Answer<{ readonly automations: readonly Automation[]; readonly canManage: boolean }>
    >
    post(body: AutomationPlan): Promise<Answer<unknown>>
}

const routes = (client: PostdotClient, projectId: string) =>
    (client.api.projects({ projectId }) as unknown as { readonly automations: AutomationRoutes })
        .automations

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

function settled({ error, status }: Answer<unknown>): void {
    if (error !== null) throw parseApiError(status, error)
}

export async function listAutomations(client: PostdotClient, projectId: string) {
    return read(await routes(client, projectId).get())
}

export async function saveAutomation(
    client: PostdotClient,
    projectId: string,
    automationId: string | null,
    plan: AutomationPlan
) {
    settled(
        automationId === null
            ? await routes(client, projectId).post(plan)
            : await routes(client, projectId)({ automationId }).patch(plan)
    )
}

export async function setAutomationPaused(
    client: PostdotClient,
    projectId: string,
    automationId: string,
    paused: boolean
) {
    settled(
        await routes(
            client,
            projectId
        )({ automationId }).patch({ status: paused ? 'paused' : 'active' })
    )
}

export async function deleteAutomation(
    client: PostdotClient,
    projectId: string,
    automationId: string
) {
    settled(await routes(client, projectId)({ automationId }).delete())
}

/** The agent works while one waits: the answer comes when it is done. */
export async function runAutomation(
    connection: SharedConnection,
    projectId: string,
    automationId: string
): Promise<AutomationRun> {
    return (await sharedJson(
        connection,
        `/api/projects/${encodeURIComponent(projectId)}/automations/${encodeURIComponent(automationId)}/run`,
        { method: 'POST' },
        300_000
    )) as AutomationRun
}

export async function listRuns(client: PostdotClient, projectId: string, automationId: string) {
    return read(
        await routes(client, projectId)({ automationId }).runs.get({ query: { limit: 20 } })
    ).runs
}
