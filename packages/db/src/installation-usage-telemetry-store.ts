import type { DatabaseHandle } from './client'

/** The weekly usage pulse is on by default (SPEC-024); a saved choice always wins. */
export const defaultUsageTelemetryEnabled = true

export type UsageAttemptStatus = 'sent' | 'failed' | 'invalid_pulse'

export interface InstallationUsageTelemetry {
    readonly enabled: boolean
    readonly noticeDismissedAt: number | null
    readonly noticeDismissedWithEndpoint: boolean
    readonly noticeShownAt: number | null
    readonly noticeShownWithEndpoint: boolean
    readonly lastSentAt: number | null
    readonly pendingNonce: string | null
    readonly pendingWeek: string | null
    readonly failureCount: number
    readonly nextAttemptAt: number | null
    readonly lastAttemptAt: number | null
    readonly lastAttemptStatus: UsageAttemptStatus | null
    readonly updatedAt: number | null
}

export interface InstallationUsageTelemetryStore {
    read(): Promise<InstallationUsageTelemetry>
    write(input: { readonly enabled: boolean }): Promise<InstallationUsageTelemetry>
    /** Records a dismissal for the current notice cycle; true only the first time per cycle. */
    dismissNotice(endpointConfigured: boolean): Promise<boolean>
    /** Records that an administrator was shown the notice; true only the first time per cycle. */
    recordNoticeShown(endpointConfigured: boolean): Promise<boolean>
    recordPending(nonce: string, week: string): Promise<void>
    clearPending(): Promise<void>
    recordSent(at: number): Promise<void>
    recordFailure(
        at: number,
        status: Exclude<UsageAttemptStatus, 'sent'>,
        nextAttemptAt: number
    ): Promise<void>
    armNextAttempt(at: number): Promise<void>
}

interface PersistedRow {
    readonly enabled: number
    readonly noticeDismissedAt: number | null
    readonly noticeDismissedWithEndpoint: number
    readonly noticeShownAt: number | null
    readonly noticeShownWithEndpoint: number
    readonly lastSentAt: number | null
    readonly pendingNonce: string | null
    readonly pendingWeek: string | null
    readonly failureCount: number
    readonly nextAttemptAt: number | null
    readonly lastAttemptAt: number | null
    readonly lastAttemptStatus: UsageAttemptStatus | null
    readonly updatedAt: number
}

const emptyState = (initialEnabled: boolean): InstallationUsageTelemetry => ({
    enabled: initialEnabled,
    noticeDismissedAt: null,
    noticeDismissedWithEndpoint: false,
    noticeShownAt: null,
    noticeShownWithEndpoint: false,
    lastSentAt: null,
    pendingNonce: null,
    pendingWeek: null,
    failureCount: 0,
    nextAttemptAt: null,
    lastAttemptAt: null,
    lastAttemptStatus: null,
    updatedAt: null,
})

/**
 * The saved switch, the notice cycle, the pending attempt and the send state.
 * Every write updates one logical column group in its own statement, so
 * concurrent writers (two administrators, a send racing a switch flip) can
 * never revert each other's columns with a stale whole-row copy.
 *
 * Environment variables only seed the initial switch value until an
 * administrator saves: `POSTDOT_TELEMETRY=false` starts off, anything else
 * starts on. `DO_NOT_TRACK=1` is applied by the caller as a hard override,
 * so the saved choice stays intact.
 *
 * The notice has two cycles: before any endpoint is configured, and once a
 * release configures one. Dismissing or showing in one cycle does not settle
 * the other, so the first sending release discloses itself again.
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
               notice_dismissed_with_endpoint as "noticeDismissedWithEndpoint",
               notice_shown_at as "noticeShownAt",
               notice_shown_with_endpoint as "noticeShownWithEndpoint",
               last_sent_at as "lastSentAt",
               pending_nonce as "pendingNonce",
               pending_week as "pendingWeek",
               failure_count as "failureCount",
               next_attempt_at as "nextAttemptAt",
               last_attempt_at as "lastAttemptAt",
               last_attempt_status as "lastAttemptStatus",
               updated_at as "updatedAt"
        from installation_usage_telemetry
        where id = 'default'
    `)
    const ensureStatement = sql.statement<void, [number, number]>(`
        insert into installation_usage_telemetry (
            id, enabled, notice_dismissed_with_endpoint, notice_shown_with_endpoint,
            failure_count, updated_at
        ) values ('default', ?1, 0, 0, 0, ?2)
        on conflict (id) do nothing
    `)

    function update(sqlText: string) {
        return sql.statement<{ readonly changes?: number }, [number | string | null, number]>(`
            update installation_usage_telemetry set ${sqlText}, updated_at = ?2 where id = 'default'
        `)
    }

    const setEnabled = update('enabled = ?1')
    const setDismissedAt = sql.statement<{ readonly changes?: number }, [number, number, number]>(`
        update installation_usage_telemetry
           set notice_dismissed_at = ?1, updated_at = ?3
         where id = 'default'
           and (notice_dismissed_at is null or notice_dismissed_with_endpoint < ?2)
    `)
    const setDismissedEra = update('notice_dismissed_with_endpoint = ?1')
    const setShownAt = sql.statement<{ readonly changes?: number }, [number, number, number]>(`
        update installation_usage_telemetry
           set notice_shown_at = ?1, updated_at = ?3
         where id = 'default'
           and (notice_shown_at is null or notice_shown_with_endpoint < ?2)
    `)
    const setShownEra = update('notice_shown_with_endpoint = ?1')
    const setLastSent = update('last_sent_at = ?1')
    const setPendingNonce = update('pending_nonce = ?1')
    const setPendingWeek = update('pending_week = ?1')
    const bumpFailures = sql.statement<void, [number]>(`
        update installation_usage_telemetry
           set failure_count = failure_count + 1, updated_at = ?1
         where id = 'default'
    `)
    const setFailureCount = update('failure_count = ?1')
    const setNextAttempt = update('next_attempt_at = ?1')
    const setLastAttemptAt = update('last_attempt_at = ?1')
    const setLastAttemptStatus = update('last_attempt_status = ?1')

    async function ensureRow() {
        await ensureStatement.run(initial ? 1 : 0, now())
    }

    async function read(): Promise<InstallationUsageTelemetry> {
        const row = await readStatement.get()
        if (row === null) return emptyState(initial)
        return {
            enabled: row.enabled === 1,
            noticeDismissedAt: row.noticeDismissedAt,
            noticeDismissedWithEndpoint: row.noticeDismissedWithEndpoint === 1,
            noticeShownAt: row.noticeShownAt,
            noticeShownWithEndpoint: row.noticeShownWithEndpoint === 1,
            lastSentAt: row.lastSentAt,
            pendingNonce: row.pendingNonce,
            pendingWeek: row.pendingWeek,
            failureCount: Number(row.failureCount),
            nextAttemptAt: row.nextAttemptAt,
            lastAttemptAt: row.lastAttemptAt,
            lastAttemptStatus: row.lastAttemptStatus,
            updatedAt: row.updatedAt,
        }
    }

    async function setOne(
        statement: ReturnType<typeof update>,
        value: number | string | null
    ): Promise<boolean> {
        await ensureRow()
        const result = await statement.run(value, now())
        return (result?.changes ?? 0) > 0
    }

    async function clearPendingColumns() {
        await setOne(setPendingNonce, null)
        await setOne(setPendingWeek, null)
    }

    async function recordAttempt(at: number, status: UsageAttemptStatus) {
        await setOne(setLastAttemptAt, at)
        await setOne(setLastAttemptStatus, status)
    }

    return {
        read,
        async write(input) {
            await setOne(setEnabled, input.enabled ? 1 : 0)
            return read()
        },
        async dismissNotice(endpointConfigured) {
            await ensureRow()
            const era = endpointConfigured ? 1 : 0
            const result = await setDismissedAt.run(now(), era, now())
            if ((result?.changes ?? 0) === 0) return false
            await setOne(setDismissedEra, era)
            return true
        },
        async recordNoticeShown(endpointConfigured) {
            await ensureRow()
            const era = endpointConfigured ? 1 : 0
            const result = await setShownAt.run(now(), era, now())
            if ((result?.changes ?? 0) === 0) return false
            await setOne(setShownEra, era)
            return true
        },
        async recordPending(nonce, week) {
            await setOne(setPendingNonce, nonce)
            await setOne(setPendingWeek, week)
        },
        async clearPending() {
            await clearPendingColumns()
        },
        async recordSent(at) {
            await setOne(setLastSent, at)
            await setOne(setNextAttempt, null)
            await setOne(setFailureCount, 0)
            await clearPendingColumns()
            await recordAttempt(at, 'sent')
        },
        async recordFailure(at, status, nextAttemptAt) {
            await ensureRow()
            await bumpFailures.run(now())
            await setOne(setNextAttempt, nextAttemptAt)
            await recordAttempt(at, status)
        },
        async armNextAttempt(at) {
            await setOne(setNextAttempt, at)
        },
    }
}
