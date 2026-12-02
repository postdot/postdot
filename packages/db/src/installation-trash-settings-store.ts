import type { DatabaseHandle } from './client'

/** How long deleted posts stay in the trash before they are deleted forever (ADR-107). */
export const defaultPostRetentionDays = 30
export const minimumPostRetentionDays = 1
export const maximumPostRetentionDays = 3650

export interface InstallationTrashSettings {
    readonly postRetentionDays: number
    /** null while the installation still uses the initial value (environment or default). */
    readonly updatedAt: number | null
}

export interface InstallationTrashSettingsStore {
    read(): Promise<InstallationTrashSettings>
    write(input: { readonly postRetentionDays: number }): Promise<InstallationTrashSettings>
}

export function isValidPostRetentionDays(value: number): boolean {
    return (
        Number.isSafeInteger(value) &&
        value >= minimumPostRetentionDays &&
        value <= maximumPostRetentionDays
    )
}

/**
 * The retention is runtime configuration: Studio, the API, MCP and the CLI change it, and an
 * environment value only seeds it until an administrator saves one.
 */
export function createInstallationTrashSettingsStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number; readonly initialPostRetentionDays?: number } = {}
): InstallationTrashSettingsStore {
    const now = options.now ?? Date.now
    const initial = options.initialPostRetentionDays ?? defaultPostRetentionDays
    if (!isValidPostRetentionDays(initial))
        throw new Error(
            `The initial post retention must be between ${minimumPostRetentionDays} and ${maximumPostRetentionDays} days`
        )
    const sql = database.sql
    const readStatement = sql.statement<
        { readonly postRetentionDays: number; readonly updatedAt: number },
        []
    >(`
        select post_retention_days as "postRetentionDays",
               updated_at as "updatedAt"
        from installation_trash_settings
        where id = 'default'
    `)
    const writeStatement = sql.statement<void, [postRetentionDays: number, updatedAt: number]>(`
        insert into installation_trash_settings (id, post_retention_days, updated_at)
        values ('default', ?1, ?2)
        on conflict (id) do update set
            post_retention_days = excluded.post_retention_days,
            updated_at = excluded.updated_at
    `)
    return {
        async read() {
            const row = await readStatement.get()
            return row === null
                ? { postRetentionDays: initial, updatedAt: null }
                : { postRetentionDays: row.postRetentionDays, updatedAt: row.updatedAt }
        },
        async write(input) {
            if (!isValidPostRetentionDays(input.postRetentionDays))
                throw new RangeError(
                    `The post retention must be between ${minimumPostRetentionDays} and ${maximumPostRetentionDays} days`
                )
            const updatedAt = now()
            await writeStatement.run(input.postRetentionDays, updatedAt)
            return { postRetentionDays: input.postRetentionDays, updatedAt }
        },
    }
}
