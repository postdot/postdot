import type { DatabaseHandle } from './client'

const dayMs = 24 * 60 * 60 * 1000
export const defaultTemporaryVideoRetentionDays = 7
export const minimumTemporaryVideoRetentionDays = 1
export const maximumTemporaryVideoRetentionDays = 3650

export interface InstallationMediaSettings {
    /** Budget for original media across all projects in the active store; null means none. */
    readonly maxSourceBytes: number | null
    /** Time a temporary video stays in the library after its confirmed delivery. */
    readonly temporaryVideoRetentionMs: number
    /** null while the installation still uses the initial value (environment or default). */
    readonly updatedAt: number | null
}

export interface InstallationMediaSettingsWrite {
    readonly maxSourceBytes: number | null
    readonly temporaryVideoRetentionDays: number
}

export interface InstallationMediaSettingsStore {
    read(): Promise<InstallationMediaSettings>
    write(input: InstallationMediaSettingsWrite): Promise<InstallationMediaSettings>
}

export function isValidTemporaryVideoRetentionDays(value: number): boolean {
    return (
        Number.isSafeInteger(value) &&
        value >= minimumTemporaryVideoRetentionDays &&
        value <= maximumTemporaryVideoRetentionDays
    )
}

export function isValidMediaSourceBudget(value: number | null): boolean {
    return value === null || (Number.isSafeInteger(value) && value > 0)
}

/**
 * The media budget and video retention are runtime configuration: Studio, the API, MCP and the
 * CLI change them, and environment values only seed them until an administrator saves.
 */
export function createInstallationMediaSettingsStore(
    database: DatabaseHandle,
    options: {
        readonly now?: () => number
        readonly initialMaxSourceBytes?: number | null
        readonly initialTemporaryVideoRetentionMs?: number
    } = {}
): InstallationMediaSettingsStore {
    const now = options.now ?? Date.now
    const initialMaxSourceBytes = options.initialMaxSourceBytes ?? null
    const initialRetentionMs =
        options.initialTemporaryVideoRetentionMs ?? defaultTemporaryVideoRetentionDays * dayMs
    if (!isValidMediaSourceBudget(initialMaxSourceBytes))
        throw new Error('The initial media budget must be a positive whole number of bytes')
    if (!Number.isSafeInteger(initialRetentionMs) || initialRetentionMs <= 0)
        throw new Error('The initial temporary video retention must be positive')
    const sql = database.sql
    const readStatement = sql.statement<
        {
            readonly maxSourceBytes: number | string | null
            readonly retentionDays: number | string
            readonly updatedAt: number | string
        },
        []
    >(`
        select max_source_bytes as "maxSourceBytes",
               temporary_video_retention_days as "retentionDays",
               updated_at as "updatedAt"
        from installation_media_settings
        where id = 'default'
    `)
    const writeStatement = sql.statement<
        void,
        [maxSourceBytes: number | null, retentionDays: number, updatedAt: number]
    >(`
        insert into installation_media_settings (
            id, max_source_bytes, temporary_video_retention_days, updated_at
        )
        values ('default', ?1, ?2, ?3)
        on conflict (id) do update set
            max_source_bytes = excluded.max_source_bytes,
            temporary_video_retention_days = excluded.temporary_video_retention_days,
            updated_at = excluded.updated_at
    `)
    return {
        async read() {
            const row = await readStatement.get()
            if (row === null)
                return {
                    maxSourceBytes: initialMaxSourceBytes,
                    temporaryVideoRetentionMs: initialRetentionMs,
                    updatedAt: null,
                }
            return {
                maxSourceBytes: row.maxSourceBytes === null ? null : Number(row.maxSourceBytes),
                temporaryVideoRetentionMs: Number(row.retentionDays) * dayMs,
                updatedAt: Number(row.updatedAt),
            }
        },
        async write(input) {
            if (!isValidMediaSourceBudget(input.maxSourceBytes))
                throw new RangeError('The media budget must be a positive whole number of bytes')
            if (!isValidTemporaryVideoRetentionDays(input.temporaryVideoRetentionDays))
                throw new RangeError(
                    `The video retention must be between ${minimumTemporaryVideoRetentionDays} and ${maximumTemporaryVideoRetentionDays} days`
                )
            const updatedAt = now()
            await writeStatement.run(
                input.maxSourceBytes,
                input.temporaryVideoRetentionDays,
                updatedAt
            )
            return {
                maxSourceBytes: input.maxSourceBytes,
                temporaryVideoRetentionMs: input.temporaryVideoRetentionDays * dayMs,
                updatedAt,
            }
        },
    }
}
