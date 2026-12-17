import type { DatabaseHandle } from './client'

/** Whether this server asks GitHub for the latest release and shows the notice in Studio. */
export const defaultCheckForUpdates = true

export interface InstallationUpdateSettings {
    readonly checkForUpdates: boolean
    readonly updatedAt: number | null
}

export interface InstallationUpdateSettingsStore {
    read(): Promise<InstallationUpdateSettings>
    write(input: { readonly checkForUpdates: boolean }): Promise<InstallationUpdateSettings>
}

interface InstallationUpdateSettingsRow {
    readonly checkForUpdates: number
    readonly updatedAt: number
}

/**
 * The environment seed applies only while no administrator has saved a value, so a saved
 * choice survives a restart that still carries the variable.
 */
export function createInstallationUpdateSettingsStore(
    database: DatabaseHandle,
    options: {
        readonly now?: () => number
        readonly initialCheckForUpdates?: boolean
    } = {}
): InstallationUpdateSettingsStore {
    const now = options.now ?? Date.now
    const initial = options.initialCheckForUpdates ?? defaultCheckForUpdates
    const sql = database.sql
    const readStatement = sql.statement<InstallationUpdateSettingsRow, []>(`
        select check_for_updates as "checkForUpdates",
               updated_at as "updatedAt"
        from installation_update_settings
        where id = 'default'
    `)
    const writeStatement = sql.statement<void, [checkForUpdates: number, updatedAt: number]>(`
        insert into installation_update_settings (
            id,
            check_for_updates,
            updated_at
        ) values ('default', ?1, ?2)
        on conflict (id) do update set
            check_for_updates = excluded.check_for_updates,
            updated_at = excluded.updated_at
    `)

    return {
        async read(): Promise<InstallationUpdateSettings> {
            const row = await readStatement.get()
            if (row === null) return { checkForUpdates: initial, updatedAt: null }
            return { checkForUpdates: row.checkForUpdates === 1, updatedAt: row.updatedAt }
        },
        async write(input: {
            readonly checkForUpdates: boolean
        }): Promise<InstallationUpdateSettings> {
            const updatedAt = now()
            await writeStatement.run(input.checkForUpdates ? 1 : 0, updatedAt)
            return { checkForUpdates: input.checkForUpdates, updatedAt }
        },
    }
}
