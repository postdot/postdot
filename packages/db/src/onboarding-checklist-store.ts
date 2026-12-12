import { readUserApiKeyMetadata } from '@postdot/core'

import type { DatabaseHandle } from './client'

export interface OnboardingChecklistSteps {
    readonly project: boolean
    readonly channel: boolean
    readonly draft: boolean
    readonly scheduled: boolean
    readonly agent: boolean
}

export interface OnboardingChecklistState {
    readonly steps: OnboardingChecklistSteps
    readonly complete: boolean
    readonly dismissed: boolean
    readonly dismissedAt: number | null
}

export interface OnboardingChecklistStore {
    /** Returns the dismissal time for the user, or null when the checklist still shows. */
    readDismissedAt(userId: string): Promise<number | null>
    /** Hides the checklist for the user on every device. */
    dismiss(userId: string, now: number): Promise<void>
    /** Shows the checklist again by removing the dismissal row. */
    restore(userId: string): Promise<void>
    /**
     * Derives every step from real data. The caller passes the projects the
     * user may access (already access-checked), so the queries below never
     * widen what the user can see. Step one is exactly that list being
     * non-empty. Project, channel, draft and scheduled steps are "ever
     * done" milestones per project: once the work is observed, the step
     * stays done even when the underlying row moves on (a draft that gets
     * scheduled is still a drafted post; a deleted draft was still
     * written). The agent step reflects a currently connected agent.
     */
    getState(userId: string, projectIds: readonly string[]): Promise<OnboardingChecklistState>
}

/** The per-user first-run checklist: dismissal kept server-side, steps derived from data. */
export function createOnboardingChecklistStore(database: DatabaseHandle): OnboardingChecklistStore {
    const { sql } = database
    const read = sql.statement<{ readonly dismissedAt: number | bigint | string }, [string]>(
        'select dismissed_at as "dismissedAt" from onboarding_checklist_dismissals where user_id = ?1'
    )
    const insert = sql.statement(
        `insert into onboarding_checklist_dismissals (user_id, dismissed_at)
         values (?1, ?2) on conflict(user_id) do update set dismissed_at = excluded.dismissed_at`
    )
    const remove = sql.statement('delete from onboarding_checklist_dismissals where user_id = ?1')
    const agentKeys = sql.statement<
        { readonly name: string | null; readonly metadata: string | null },
        [string]
    >(
        `select name, metadata from apikey
         where reference_id = ?1 and enabled = 1`
    )
    const recordMilestone = sql.statement<never, [string, string, string, number]>(
        `insert into onboarding_checklist_milestones (user_id, project_id, step, recorded_at)
         values (?1, ?2, ?3, ?4) on conflict(user_id, project_id, step) do nothing`
    )

    async function readDismissedAt(userId: string): Promise<number | null> {
        const row = await read.get(userId)
        return row === null ? null : Number(row.dismissedAt)
    }

    async function projectIdsWhere(
        query: string,
        projectIds: readonly string[]
    ): Promise<ReadonlySet<string>> {
        const rows = await sql
            .statement<{ readonly projectId: string }, string[]>(query)
            .all(...projectIds)
        return new Set(rows.map(row => row.projectId))
    }

    async function recordedSteps(
        userId: string,
        projectIds: readonly string[]
    ): Promise<ReadonlySet<string>> {
        if (projectIds.length === 0) return new Set()
        const placeholders = projectIds.map((_, index) => `?${index + 2}`).join(', ')
        const rows = await sql
            .statement<{ readonly step: string }, [string, ...string[]]>(
                `select step from onboarding_checklist_milestones
                 where user_id = ?1 and project_id in (${placeholders})`
            )
            .all(userId, ...projectIds)
        return new Set(rows.map(row => row.step))
    }

    return {
        readDismissedAt,
        async dismiss(userId, now) {
            await insert.run(userId, now)
        },
        async restore(userId) {
            await remove.run(userId)
        },
        async getState(userId, projectIds) {
            const unique = [...new Set(projectIds.filter(id => id.length > 0))]
            const placeholders = unique.map((_, index) => `?${index + 1}`).join(', ')

            let channelProjects: ReadonlySet<string> = new Set()
            let draftProjects: ReadonlySet<string> = new Set()
            let scheduledProjects: ReadonlySet<string> = new Set()
            if (unique.length > 0) {
                channelProjects = await projectIdsWhere(
                    `select distinct project_id as "projectId" from project_channel_attachments
                     where state = 'active' and project_id in (${placeholders})`,
                    unique
                )
                draftProjects = await projectIdsWhere(
                    `select distinct project_id as "projectId" from publications
                     where state = 'draft' and project_id in (${placeholders})`,
                    unique
                )
                scheduledProjects = await projectIdsWhere(
                    `select distinct project_id as "projectId" from publications
                     where state in ('scheduled', 'ready', 'publishing', 'published')
                       and project_id in (${placeholders})`,
                    unique
                )
            }
            // A scheduled post was drafted first: scheduling counts as a
            // written draft even when no draft-state row remains.
            const draftedProjects = new Set([...draftProjects, ...scheduledProjects])

            // Record this observation so the step stays done when the work
            // moves on (a draft gets scheduled, a channel is detached).
            const recordedAt = Date.now()
            for (const projectId of unique) {
                await recordMilestone.run(userId, projectId, 'project', recordedAt)
                if (channelProjects.has(projectId)) {
                    await recordMilestone.run(userId, projectId, 'channel', recordedAt)
                }
                if (draftedProjects.has(projectId)) {
                    await recordMilestone.run(userId, projectId, 'draft', recordedAt)
                }
                if (scheduledProjects.has(projectId)) {
                    await recordMilestone.run(userId, projectId, 'scheduled', recordedAt)
                }
            }
            const milestones = await recordedSteps(userId, unique)

            const keys = await agentKeys.all(userId)
            const agent = keys.some(key => {
                if (key.name === 'Studio assistant') return true
                if (key.metadata === null) return false
                let metadata: unknown
                try {
                    metadata = JSON.parse(key.metadata) as unknown
                } catch {
                    return false
                }
                return readUserApiKeyMetadata(metadata)?.postdotKeyOrigin === 'quick-start'
            })
            const steps: OnboardingChecklistSteps = {
                project: unique.length > 0,
                channel: milestones.has('channel'),
                draft: milestones.has('draft'),
                scheduled: milestones.has('scheduled'),
                agent,
            }
            const dismissedAt = await readDismissedAt(userId)
            return {
                steps,
                complete:
                    steps.project && steps.channel && steps.draft && steps.scheduled && steps.agent,
                dismissed: dismissedAt !== null,
                dismissedAt,
            }
        },
    }
}
