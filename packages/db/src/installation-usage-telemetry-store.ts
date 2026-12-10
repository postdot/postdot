import type { DatabaseHandle } from './client'

/** The weekly usage pulse is on by default (SPEC-024); a saved choice always wins. */
export const defaultUsageTelemetryEnabled = true

export interface InstallationUsageTelemetry {
    readonly enabled: boolean
    readonly noticeDismissedAt: number | null
    readonly lastSentAt: number | null
    readonly updatedAt: number | null
}

export interface InstallationUsageTelemetryStore {
    read(): Promise<InstallationUsageTelemetry>
    write(input: { readonly enabled: boolean }): Promise<InstallationUsageTelemetry>
    dismissNotice(): Promise<boolean>
    recordSent(at: number): Promise<void>
}

interface PersistedRow {
    readonly enabled: number
    readonly noticeDismissedAt: number | null
    readonly lastSentAt: number | null
    readonly updatedAt: number
}

/**
 * The saved switch, the one-time notice dismissal and the last send time live here.
 * Environment variables only seed the initial value until an administrator saves:
 * `POSTDOT_TELEMETRY=false` starts off, anything else starts on. `DO_NOT_TRACK=1`
 * is applied by the caller as a hard override, so the saved choice is kept intact.
 */
export function createInstallationUsageTelemetryStore(
    database: DatabaseHandle,
    options: {
        readonly now?: () => number
        readonly initialEnabled?: boolean
    } = {}
): InstallationUsageTelemetryStore {
    const now = options.now ?? Date.now
    const initial = options.initialEnabled ?? defaultUsageTelemetryEnabled
    const sql = database.sql
    const readStatement = sql.statement<PersistedRow, []>(`
        select enabled,
               notice_dismissed_at as "noticeDismissedAt",
               last_sent_at as "lastSentAt",
               updated_at as "updatedAt"
        from installation_usage_telemetry
        where id = 'default'
    `)
    const upsertStatement = sql.statement<void, [number, number | null, number | null, number]>(`
        insert into installation_usage_telemetry (
            id, enabled, notice_dismissed_at, last_sent_at, updated_at
        ) values ('default', ?1, ?2, ?3, ?4)
        on conflict (id) do update set
            enabled = excluded.enabled,
            notice_dismissed_at = excluded.notice_dismissed_at,
            last_sent_at = excluded.last_sent_at,
            updated_at = excluded.updated_at
    `)

    async function read(): Promise<InstallationUsageTelemetry> {
        const row = await readStatement.get()
        if (row === null) {
            return { enabled: initial, noticeDismissedAt: null, lastSentAt: null, updatedAt: null }
        }
        return {
            enabled: row.enabled === 1,
            noticeDismissedAt: row.noticeDismissedAt,
            lastSentAt: row.lastSentAt,
            updatedAt: row.updatedAt,
        }
    }

    async function persist(next: {
        readonly enabled: boolean
        readonly noticeDismissedAt: number | null
        readonly lastSentAt: number | null
    }): Promise<InstallationUsageTelemetry> {
        const updatedAt = now()
        await upsertStatement.run(
            next.enabled ? 1 : 0,
            next.noticeDismissedAt,
            next.lastSentAt,
            updatedAt
        )
        return { ...next, updatedAt }
    }

    return {
        read,
        async write(input) {
            const current = await read()
            return persist({
                enabled: input.enabled,
                noticeDismissedAt: current.noticeDismissedAt,
                lastSentAt: current.lastSentAt,
            })
        },
        async dismissNotice() {
            const current = await read()
            if (current.noticeDismissedAt !== null) return false
            await persist({
                enabled: current.enabled,
                noticeDismissedAt: now(),
                lastSentAt: current.lastSentAt,
            })
            return true
        },
        async recordSent(at) {
            const current = await read()
            await persist({
                enabled: current.enabled,
                noticeDismissedAt: current.noticeDismissedAt,
                lastSentAt: at,
            })
        },
    }
}
