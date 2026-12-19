import type { DatabaseHandle } from './client'

/**
 * Composer writing help storage (migration 0085): the installation switch, each person's
 * opt-out and the per-action usage counter. No proposed or accepted text is ever stored
 * here; the counter holds action names and counts only.
 */
export function createAssistantComposerStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number } = {}
) {
    const { sql } = database
    const now = options.now ?? Date.now

    const readEnabledStatement = sql.statement<{ readonly enabled: number }, []>(`
        select enabled from installation_composer_assist_settings where id = 'default'
    `)
    const writeEnabledStatement = sql.statement<void, [number, number]>(`
        insert into installation_composer_assist_settings (id, enabled, updated_at)
        values ('default', ?1, ?2)
        on conflict (id) do update set enabled = excluded.enabled, updated_at = excluded.updated_at
    `)
    const readOptOutStatement = sql.statement<{ readonly optedOut: number }, [string]>(`
        select opted_out as "optedOut" from assistant_composer_preferences where user_id = ?1
    `)
    const writeOptOutStatement = sql.statement<void, [string, number, number]>(`
        insert into assistant_composer_preferences (user_id, opted_out, updated_at)
        values (?1, ?2, ?3)
        on conflict (user_id) do update set opted_out = excluded.opted_out, updated_at = excluded.updated_at
    `)
    const incrementUsageStatement = sql.statement<void, [string, number]>(`
        insert into assistant_composer_usage (action, count, updated_at)
        values (?1, 1, ?2)
        on conflict (action) do update set count = assistant_composer_usage.count + 1, updated_at = excluded.updated_at
    `)
    const readUsageStatement = sql.statement<
        { readonly action: string; readonly count: number },
        []
    >(`
        select action, count from assistant_composer_usage order by action
    `)

    return {
        /** The installation switch; absent reads as off. */
        async readEnabled(): Promise<boolean> {
            const row = await readEnabledStatement.get()
            return row?.enabled === 1
        },
        async writeEnabled(enabled: boolean): Promise<void> {
            await writeEnabledStatement.run(enabled ? 1 : 0, now())
        },
        /** A person's opt-out; absent reads as not opted out. */
        async readOptOut(userId: string): Promise<boolean> {
            const row = await readOptOutStatement.get(userId)
            return row?.optedOut === 1
        },
        async writeOptOut(userId: string, optedOut: boolean): Promise<void> {
            await writeOptOutStatement.run(userId, optedOut ? 1 : 0, now())
        },
        /** Counts one proposal of the named action. */
        async incrementUsage(action: string): Promise<void> {
            await incrementUsageStatement.run(action, now())
        },
        async readUsage(): Promise<Record<string, number>> {
            const rows = await readUsageStatement.all()
            const usage: Record<string, number> = {}
            for (const row of rows) usage[row.action] = row.count
            return usage
        },
    }
}

export type AssistantComposerStore = ReturnType<typeof createAssistantComposerStore>
