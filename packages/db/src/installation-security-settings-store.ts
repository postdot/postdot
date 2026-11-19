import type { DatabaseHandle } from './client'

export interface InstallationSecuritySettings {
    readonly requireTwoFactor: boolean
    readonly updatedAt: number | null
}

export interface InstallationSecuritySettingsStore {
    read(): Promise<InstallationSecuritySettings>
    write(input: { readonly requireTwoFactor: boolean }): Promise<InstallationSecuritySettings>
}

interface InstallationSecuritySettingsRow {
    readonly requireTwoFactor: number
    readonly updatedAt: number
}

export function createInstallationSecuritySettingsStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number } = {}
): InstallationSecuritySettingsStore {
    const now = options.now ?? Date.now
    const sql = database.sql
    const readStatement = sql.statement<InstallationSecuritySettingsRow, []>(`
        select require_two_factor as "requireTwoFactor",
               updated_at as "updatedAt"
        from installation_security_settings
        where id = 'default'
    `)
    const writeStatement = sql.statement<void, [requireTwoFactor: number, updatedAt: number]>(`
        insert into installation_security_settings (
            id,
            require_two_factor,
            updated_at
        ) values ('default', ?1, ?2)
        on conflict (id) do update set
            require_two_factor = excluded.require_two_factor,
            updated_at = excluded.updated_at
    `)

    return {
        async read(): Promise<InstallationSecuritySettings> {
            const row = await readStatement.get()
            if (row === null) {
                return { requireTwoFactor: false, updatedAt: null }
            }
            return {
                requireTwoFactor: row.requireTwoFactor === 1,
                updatedAt: row.updatedAt,
            }
        },
        async write(input: {
            readonly requireTwoFactor: boolean
        }): Promise<InstallationSecuritySettings> {
            const updatedAt = now()
            await writeStatement.run(input.requireTwoFactor ? 1 : 0, updatedAt)
            return {
                requireTwoFactor: input.requireTwoFactor,
                updatedAt,
            }
        },
    }
}
