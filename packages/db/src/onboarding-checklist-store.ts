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
     * non-empty. Channel, draft and scheduled steps are "ever done"
     * milestones per project: once the work is observed, the step stays
     * done even when the underlying row moves on (a draft that gets
     * scheduled is still a drafted post; a deleted draft was still
     * written). The agent step reflects a currently connected agent: a
     * quick-start key counts only after its first use (recorded usage, or the
     * legacy request counters from before usage rows existed), never on mint,
     * and an OAuth grant counts once it has a recorded first use.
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
    // A quick-start key counts only once the agent's first call is recorded:
    // minting happens inside the connect wizard, before any connection
    // exists, so a minted-but-unused key must not complete the step
    // (onboarding-06 phantom step 5). Connections from before api_key_usage
    // existed carry the legacy request counters instead, and count the same.
    const agentKeys = sql.statement<{ readonly metadata: string | null }, [string]>(
        `select key.metadata from apikey key
         left join api_key_usage usage on usage.api_key_id = key.id
         where key.reference_id = ?1 and key.enabled = 1
           and (usage.api_key_id is not null
                or key.last_request is not null
                or coalesce(key.request_count, 0) > 0)`
    )
    // An OAuth agent connection counts once the grant has a recorded first
    // use (touchGrantUse stamps last_used_at), so existing installations
    // never regress to an undone step when only the grant remains.
    const hasUsedOAuthGrant = sql.statement<
        { readonly present: number | bigint | string },
        [string]
    >(
        `select 1 as present from oauth_grants
         where user_id = ?1 and last_used_at is not null and revoked_at is null limit 1`
    )
    // The built-in Studio assistant's key is the one the server linked
    // into assistant_people when it minted it. That link is server-written;
    // a key's display name is not, so the name never counts here.
    const hasAssistantPeopleKey = sql.statement<
        { readonly present: number | bigint | string },
        [string]
    >(
        `select 1 as present from apikey key
         join assistant_people people on people.api_key_id = key.id
         where people.user_id = ?1 and key.enabled = 1 limit 1`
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

    async function recordedStepsByProject(
        userId: string,
        projectIds: readonly string[]
    ): Promise<Map<string, Set<string>>> {
        const byProject = new Map<string, Set<string>>()
        if (projectIds.length === 0) return byProject
        const placeholders = projectIds.map((_, index) => `?${index + 2}`).join(', ')
        const rows = await sql
            .statement<
                { readonly projectId: string; readonly step: string },
                [string, ...string[]]
            >(
                `select project_id as "projectId", step from onboarding_checklist_milestones
                 where user_id = ?1 and project_id in (${placeholders})`
            )
            .all(userId, ...projectIds)
        for (const row of rows) {
            const steps = byProject.get(row.projectId) ?? new Set<string>()
            steps.add(row.step)
            byProject.set(row.projectId, steps)
        }
        return byProject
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
                       and imported_at is null
                       and project_id in (${placeholders})`,
                    unique
                )
            }
            // A scheduled post was drafted first: scheduling counts as a
            // written draft even when no draft-state row remains.
            const draftedProjects = new Set([...draftProjects, ...scheduledProjects])

            // Record each newly observed step so it stays done when the work
            // moves on (a draft gets scheduled, a channel is detached).
            // Already-recorded steps are left untouched: a steady-state
            // read writes nothing.
            const recorded = await recordedStepsByProject(userId, unique)
            const recordedAt = Date.now()
            for (const projectId of unique) {
                const done = recorded.get(projectId) ?? new Set<string>()
                const observed: string[] = []
                if (channelProjects.has(projectId)) observed.push('channel')
                if (draftedProjects.has(projectId)) observed.push('draft')
                if (scheduledProjects.has(projectId)) observed.push('scheduled')
                for (const step of observed) {
                    if (done.has(step)) continue
                    await recordMilestone.run(userId, projectId, step, recordedAt)
                    done.add(step)
                }
                recorded.set(projectId, done)
            }
            const milestones = new Set<string>()
            for (const steps of recorded.values()) {
                for (const step of steps) milestones.add(step)
            }

            const keys = await agentKeys.all(userId)
            const quickStart = keys.some(key => {
                if (key.metadata === null) return false
                let metadata: unknown
                try {
                    metadata = JSON.parse(key.metadata) as unknown
                } catch {
                    return false
                }
                return readUserApiKeyMetadata(metadata)?.postdotKeyOrigin === 'quick-start'
            })
            const agent =
                quickStart ||
                (await hasAssistantPeopleKey.get(userId)) !== null ||
                (await hasUsedOAuthGrant.get(userId)) !== null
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
