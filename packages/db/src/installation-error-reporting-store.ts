import type { DatabaseHandle } from './client'

export interface InstallationErrorReporting {
    readonly enabled: boolean
    readonly dsn: string | null
}

type PersistedSettings = Omit<InstallationErrorReporting, 'enabled'> & {
    readonly enabled: number
}

export function createInstallationErrorReportingStore(database: DatabaseHandle) {
    const read = database.sql.statement<PersistedSettings, []>(`
        select enabled, dsn from installation_error_reporting where id = 'default'
    `)
    const write = database.sql.statement<void, [enabled: number, dsn: string | null]>(`
        insert into installation_error_reporting (id, enabled, dsn) values ('default', ?1, ?2)
        on conflict (id) do update set enabled = excluded.enabled, dsn = excluded.dsn
    `)
    const seed = database.sql.statement<void, [dsn: string | null]>(`
        insert into installation_error_reporting (id, enabled, dsn) values ('default', 0, ?1)
        on conflict (id) do nothing
    `)
    return {
        async read(): Promise<InstallationErrorReporting> {
            const row = await read.get()
            return { enabled: row?.enabled === 1, dsn: row?.dsn ?? null }
        },
        async write(settings: InstallationErrorReporting): Promise<void> {
            await write.run(settings.enabled ? 1 : 0, settings.dsn)
        },
        async seed(dsn: string | null): Promise<void> {
            await seed.run(dsn)
        },
    }
}

export type InstallationErrorReportingStore = ReturnType<
    typeof createInstallationErrorReportingStore
>
