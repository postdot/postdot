import { client, unwrap } from './api-transport'

/**
 * Typed client for a project's agentic automations (issue 573 step 3).
 *
 * This module stands alone on purpose: the shared `api` object in `api.ts`
 * ships in the anonymous `/login` bundle, and automations are a signed-in
 * Studio surface. Keeping the seven calls here means the login page does
 * not grow by one byte for a feature it never shows. Only the automations
 * page imports this module, so it lands in that route's chunk alone.
 */

export type AutomationAction = 'draft' | 'schedule' | 'publish' | 'reply_comments'

export type AutomationEventKind = 'comment_received' | 'publication_failed' | 'feed_item'

export type AutomationTriggerKind = 'manual' | 'schedule' | 'event'

export interface AutomationSchedule {
    /** Weekdays (0 = Sunday to 6 = Saturday) the run may start on. */
    readonly daysOfWeek: readonly number[]
    readonly hour: number
    readonly minute: number
    readonly timeZone: string
}

export interface ProjectAutomation {
    readonly id: string
    readonly projectId: string
    readonly ownerUserId: string
    readonly name: string
    readonly instructions: string
    readonly triggerKind: AutomationTriggerKind
    /** Set only when the automation listens for an event. */
    readonly eventKind: AutomationEventKind | null
    readonly schedule: AutomationSchedule | null
    readonly allowedActions: readonly AutomationAction[]
    /** Null means every channel in the project. */
    readonly channelIds: readonly string[] | null
    readonly maxActionsPerRun: number
    readonly perRunTokenCap: number | null
    readonly model: string | null
    readonly status: 'active' | 'paused'
    readonly pausedReason: string | null
    readonly consecutiveFailures: number
    readonly nextRunAt: number | null
    readonly lastRunAt: number | null
    readonly createdAt: number
    readonly updatedAt: number
}

export type AutomationRunStatus = 'running' | 'completed' | 'failed' | 'budget_exceeded' | 'paused'

export interface ProjectAutomationRun {
    readonly id: string
    readonly automationId: string
    readonly projectId: string
    readonly triggeredBy: 'manual' | 'schedule' | 'event'
    readonly triggeredByUserId: string | null
    readonly scheduledFor: number | null
    readonly eventKind: AutomationEventKind | null
    readonly eventKey: string | null
    readonly status: AutomationRunStatus
    readonly summary: string | null
    readonly actionsTaken: readonly string[]
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
    readonly errorMessage: string | null
    readonly startedAt: number
    readonly finishedAt: number | null
}

export interface CreateAutomationInput {
    readonly name: string
    readonly instructions: string
    readonly triggerKind: AutomationTriggerKind
    readonly eventKind?: AutomationEventKind | null
    readonly schedule?: AutomationSchedule | null
    readonly allowedActions?: readonly AutomationAction[]
    readonly channelIds?: readonly string[] | null
    readonly maxActionsPerRun?: number
    readonly perRunTokenCap?: number | null
    readonly model?: string | null
}

export interface UpdateAutomationInput {
    readonly name?: string
    readonly instructions?: string
    readonly triggerKind?: AutomationTriggerKind
    readonly eventKind?: AutomationEventKind | null
    readonly schedule?: AutomationSchedule | null
    readonly allowedActions?: readonly AutomationAction[]
    readonly channelIds?: readonly string[] | null
    readonly maxActionsPerRun?: number
    readonly perRunTokenCap?: number | null
    readonly model?: string | null
    readonly status?: 'active' | 'paused'
    readonly pausedReason?: string | null
}

export const automationQueryKeys = {
    list: (projectId: string) => ['project', projectId, 'automations'] as const,
    runs: (projectId: string, automationId: string) =>
        ['project', projectId, 'automations', automationId, 'runs'] as const,
} as const

export async function listProjectAutomations(
    projectId: string
): Promise<{ readonly automations: readonly ProjectAutomation[]; readonly canManage: boolean }> {
    return unwrap(await client.api.projects({ projectId }).automations.get())
}

function toApiSchedule(schedule: AutomationSchedule | null | undefined) {
    if (schedule === undefined) return undefined
    if (schedule === null) return null
    return { ...schedule, daysOfWeek: [...schedule.daysOfWeek] }
}

export async function createProjectAutomation(
    projectId: string,
    input: CreateAutomationInput
): Promise<ProjectAutomation> {
    return unwrap(
        await client.api.projects({ projectId }).automations.post({
            ...input,
            schedule: toApiSchedule(input.schedule),
            allowedActions:
                input.allowedActions === undefined ? undefined : [...input.allowedActions],
            channelIds: input.channelIds == null ? input.channelIds : [...input.channelIds],
        })
    )
}

export async function getProjectAutomation(
    projectId: string,
    automationId: string
): Promise<ProjectAutomation> {
    return unwrap(await client.api.projects({ projectId }).automations({ automationId }).get())
}

export async function updateProjectAutomation(
    projectId: string,
    automationId: string,
    input: UpdateAutomationInput
): Promise<ProjectAutomation> {
    return unwrap(
        await client.api
            .projects({ projectId })
            .automations({ automationId })
            .patch({
                ...input,
                schedule: toApiSchedule(input.schedule),
                allowedActions:
                    input.allowedActions === undefined ? undefined : [...input.allowedActions],
                channelIds: input.channelIds == null ? input.channelIds : [...input.channelIds],
            })
    )
}

/**
 * Delete an automation and its run history. The API answers `{ deleted: true }`;
 * callers treat a resolved promise as success, because `unwrap` has already
 * turned every error status into an `ApiError`.
 */
export async function deleteProjectAutomation(
    projectId: string,
    automationId: string
): Promise<void> {
    unwrap(await client.api.projects({ projectId }).automations({ automationId }).delete())
}

export async function runProjectAutomation(
    projectId: string,
    automationId: string
): Promise<ProjectAutomationRun> {
    return unwrap(await client.api.projects({ projectId }).automations({ automationId }).run.post())
}

export async function listProjectAutomationRuns(
    projectId: string,
    automationId: string,
    limit?: number
): Promise<{ readonly runs: readonly ProjectAutomationRun[] }> {
    return unwrap(
        await client.api
            .projects({ projectId })
            .automations({ automationId })
            .runs.get({
                query: limit === undefined ? {} : { limit },
            })
    )
}
