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
     * non-empty.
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
    const hasAgentKey = sql.statement<{ readonly present: number | bigint | string }, [string]>(
        `select 1 as present from apikey
         where reference_id = ?1 and enabled = 1 limit 1`
    )

    async function readDismissedAt(userId: string): Promise<number | null> {
        const row = await read.get(userId)
        return row === null ? null : Number(row.dismissedAt)
    }

    async function existsInProjects(
        query: string,
        projectIds: readonly string[]
    ): Promise<boolean> {
        const row = await sql
            .statement<{ readonly present: number | bigint | string }, string[]>(query)
            .get(...projectIds)
        return row !== null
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

            let channel = false
            let draft = false
            let scheduled = false
            if (unique.length > 0) {
                channel = await existsInProjects(
                    `select 1 as present from project_channel_attachments
                     where state = 'active' and project_id in (${placeholders}) limit 1`,
                    unique
                )
                draft = await existsInProjects(
                    `select 1 as present from publications
                     where state = 'draft' and project_id in (${placeholders}) limit 1`,
                    unique
                )
                scheduled = await existsInProjects(
                    `select 1 as present from publications
                     where state in ('scheduled', 'ready', 'publishing', 'published')
                       and project_id in (${placeholders}) limit 1`,
                    unique
                )
            }

            const agent = (await hasAgentKey.get(userId)) !== null
            const steps: OnboardingChecklistSteps = {
                project: unique.length > 0,
                channel,
                draft,
                scheduled,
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
