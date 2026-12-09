import type { DatabaseHandle } from './client'

export interface ApiKeyUsageRecord {
    readonly lastUsedAt: number
    readonly lastClient: string
    readonly firstUsedAt: number
    readonly firstClient: string
}

/** Calls inside this window after a recorded use do not rewrite the row. */
export const apiKeyUsageWriteWindowMs = 60_000

export interface ApiKeyUsageStore {
    /**
     * Records one authenticated call and reports whether it was the key's first.
     * At most one write lands per window: the insert decides first use, and the
     * update only fires when the stored time is older than the window, so
     * `usage` is present only for a first use (where it is exact) and null otherwise.
     */
    recordUse(
        apiKeyId: string,
        clientName: string,
        now: number
    ): Promise<{ readonly usage: ApiKeyUsageRecord | null; readonly firstUse: boolean }>
    /** Reads the recorded use of the given keys; keys without a row are omitted. */
    readUsage(apiKeyIds: readonly string[]): Promise<ReadonlyMap<string, ApiKeyUsageRecord>>
}

interface UsageRow {
    readonly apiKeyId: string
    readonly lastUsedAt: number
    readonly lastClient: string
    readonly firstUsedAt: number
    readonly firstClient: string
}

const columns =
    'api_key_id as "apiKeyId", last_used_at as "lastUsedAt", last_client as "lastClient", first_used_at as "firstUsedAt", first_client as "firstClient"'

function toRecord(row: UsageRow): ApiKeyUsageRecord {
    return {
        lastUsedAt: Number(row.lastUsedAt),
        lastClient: row.lastClient,
        firstUsedAt: Number(row.firstUsedAt),
        firstClient: row.firstClient,
    }
}

/**
 * Per-key use of user API keys: the last call's time and client, and the first call's.
 * Written by the authentication path, throttled to one write per minute per key so
 * the hottest path in the product never pays for telemetry, and read by the API key
 * routes so Studio, MCP and the CLI show the same facts.
 */
export function createApiKeyUsageStore(database: DatabaseHandle): ApiKeyUsageStore {
    const { sql } = database
    const readOne = sql.statement<UsageRow, [string]>(
        `select ${columns} from api_key_usage where api_key_id = ?1`
    )
    const insert = sql.statement(
        `insert into api_key_usage (api_key_id, last_used_at, last_client, first_used_at, first_client)
         values (?1, ?2, ?3, ?2, ?3) on conflict do nothing`
    )
    const touch = sql.statement(
        `update api_key_usage set last_used_at = ?2, last_client = ?3
         where api_key_id = ?1 and last_used_at < ?4`
    )

    return {
        async recordUse(apiKeyId, clientName, now) {
            const inserted = await insert.run(apiKeyId, now, clientName)
            if (inserted.changes === 1) {
                return {
                    usage: {
                        lastUsedAt: now,
                        lastClient: clientName,
                        firstUsedAt: now,
                        firstClient: clientName,
                    },
                    firstUse: true,
                }
            }
            await touch.run(apiKeyId, now, clientName, now - apiKeyUsageWriteWindowMs)
            return { usage: null, firstUse: false }
        },
        async readUsage(apiKeyIds) {
            const unique = [...new Set(apiKeyIds)]
            const result = new Map<string, ApiKeyUsageRecord>()
            if (unique.length === 0) return result
            // One query per key keeps the statement portable across both engines; key
            // lists are the caller's own handful of keys, not a scan.
            for (const apiKeyId of unique) {
                const row = await readOne.get(apiKeyId)
                if (row !== null) result.set(apiKeyId, toRecord(row))
            }
            return result
        },
    }
}

export interface AgentOnboardingStore {
    /** Returns the dismissal time for the user, or null when the pill still shows. */
    readDismissedAt(userId: string): Promise<number | null>
    /** Hides the pill for the user on every device. */
    dismiss(userId: string, now: number): Promise<void>
    /** Shows the pill again by removing the dismissal row. */
    restore(userId: string): Promise<void>
}

/** The per-user dismissal of the "Connect your agent" pill, kept server-side. */
export function createAgentOnboardingStore(database: DatabaseHandle): AgentOnboardingStore {
    const { sql } = database
    const read = sql.statement<{ readonly dismissedAt: number }, [string]>(
        'select dismissed_at as "dismissedAt" from agent_onboarding_dismissals where user_id = ?1'
    )
    const insert = sql.statement(
        `insert into agent_onboarding_dismissals (user_id, dismissed_at)
         values (?1, ?2) on conflict(user_id) do update set dismissed_at = excluded.dismissed_at`
    )
    const remove = sql.statement('delete from agent_onboarding_dismissals where user_id = ?1')

    return {
        async readDismissedAt(userId) {
            const row = await read.get(userId)
            return row === null ? null : Number(row.dismissedAt)
        },
        async dismiss(userId, now) {
            await insert.run(userId, now)
        },
        async restore(userId) {
            await remove.run(userId)
        },
    }
}
