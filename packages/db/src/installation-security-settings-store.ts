import type { DatabaseHandle } from './client'

export interface InstallationSecuritySettings {
    readonly requireTwoFactor: boolean
    readonly updatedAt: number | null
}

export interface InstallationSecuritySettingsStore {
    read(): Promise<InstallationSecuritySettings>
    write(input: { readonly requireTwoFactor: boolean }): Promise<InstallationSecuritySettings>
    /**
     * Whether the two-factor requirement applies to this person: only accounts that can sign
     * in with a Postdot password. Accounts from the identity provider rely on its own checks.
     */
    requiresTwoFactorSetup(userId: string): Promise<boolean>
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

    const passwordAccountStatement = sql.statement<{ readonly id: string }, [userId: string]>(`
        select id from account where user_id = ?1 and provider_id = 'credential' limit 1
    `)

    const store: InstallationSecuritySettingsStore = {
        async requiresTwoFactorSetup(userId: string): Promise<boolean> {
            if (!(await store.read()).requireTwoFactor) return false
            return (await passwordAccountStatement.get(userId)) !== null
        },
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
    return store
}
