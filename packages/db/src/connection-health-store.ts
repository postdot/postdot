import { requireNonBlank, requireTimestamp } from '@postdot/core'

import type { DatabaseHandle } from './client'

/**
 * What Postdot remembers about a connection between calls.
 *
 * The credential table owns the credential; this table owns the observations around it: when a
 * call last worked, why the last one failed, the quota the platform reported, when the refresh
 * token was issued, when the background job last touched the grant, how long to wait after a
 * failure, and what a person has already been told. A connection with no row has simply not been
 * observed yet.
 */

export interface StoredConnectionFailure {
    readonly at: number
    readonly reason: 'unauthorized' | 'quota' | 'unavailable'
    readonly detail: string | null
}

export interface StoredConnectionQuota {
    readonly remaining: number
    readonly limit: number | null
    readonly resetsAt: number | null
}

/** One channel that reaches a platform, with everything known about its grant. */
export interface ConnectionHealthRecord {
    readonly channelId: string
    readonly channelName: string
    readonly channelArchived: boolean
    readonly projectIds: readonly string[]
    readonly credentialId: string
    readonly workspaceId: string
    readonly providerId: string
    readonly connectionState: 'active' | 'reconnect_required' | 'revoked'
    readonly hasRefreshToken: boolean
    readonly connectedAt: number
    readonly tokenExpiresAt: number | null
    readonly lastSuccessAt: number | null
    readonly lastFailure: StoredConnectionFailure | null
    readonly quota: StoredConnectionQuota | null
    readonly refreshTokenIssuedAt: number | null
    readonly refreshTokenLifetimeMs: number | null
    readonly lastMaintenanceAt: number | null
    readonly retryAfter: number | null
    readonly notifiedReason: string | null
}

/** A channel that uses one credential, and the project a person would open it from. */
export interface ConnectionChannelProject {
    readonly channelId: string
    readonly channelName: string
    readonly projectId: string
}

/** One active credential the background job may maintain, with its observed facts. */
export interface ConnectionMaintenanceRecord {
    readonly credentialId: string
    readonly workspaceId: string
    readonly providerId: string
    /** A project that can read the credential, the scope its refresh runs under. */
    readonly projectId: string | null
    /**
     * The actor the credential was connected by, the actor a system alert speaks as. The
     * stored attribution is a workspace actor snapshot; this resolves to its origin project
     * actor where one exists, because project journal appends must speak as a project actor
     * of the project they land in (the snapshot itself satisfies no project actor FK).
     */
    readonly connectedByActorId: string
    readonly hasRefreshToken: boolean
    readonly connectedAt: number
    readonly tokenExpiresAt: number | null
    readonly lastSuccessAt: number | null
    readonly lastMaintenanceAt: number | null
    readonly lastFailure: StoredConnectionFailure | null
    readonly quota: StoredConnectionQuota | null
    readonly refreshTokenIssuedAt: number | null
    readonly refreshTokenLifetimeMs: number | null
    readonly retryAfter: number | null
    readonly notifiedReason: string | null
    /**
     * The credential revision this snapshot was read at. Writes made from a snapshot pass it
     * back as `expectedRevision`, so a reconnect that replaced the grant in between makes the
     * stale write a no-op instead of poisoning the fresh connection.
     */
    readonly revision: number
}

interface HealthRow {
    readonly channelId: string
    readonly channelName: string
    readonly channelState: string
    readonly credentialId: string
    readonly workspaceId: string
    readonly providerId: string
    readonly connectionState: string
    readonly hasRefreshToken: number
    readonly connectedAt: number
    readonly tokenExpiresAt: number | null
    readonly lastSuccessAt: number | null
    readonly lastFailureAt: number | null
    readonly lastFailureReason: string | null
    readonly lastFailureDetail: string | null
    readonly quotaRemaining: number | null
    readonly quotaLimit: number | null
    readonly quotaResetsAt: number | null
    readonly refreshTokenIssuedAt: number | null
    readonly refreshTokenLifetimeMs: number | null
    readonly lastMaintenanceAt: number | null
    readonly retryAfter: number | null
    readonly notifiedReason: string | null
}

interface MaintenanceRow {
    readonly credentialId: string
    readonly workspaceId: string
    readonly providerId: string
    readonly projectId: string | null
    readonly connectedByActorId: string
    readonly revision: number
    readonly hasRefreshToken: number
    readonly connectedAt: number
    readonly tokenExpiresAt: number | null
    readonly lastSuccessAt: number | null
    readonly lastMaintenanceAt: number | null
    readonly lastFailureAt: number | null
    readonly lastFailureReason: string | null
    readonly lastFailureDetail: string | null
    readonly quotaRemaining: number | null
    readonly quotaLimit: number | null
    readonly quotaResetsAt: number | null
    readonly refreshTokenIssuedAt: number | null
    readonly refreshTokenLifetimeMs: number | null
    readonly retryAfter: number | null
    readonly notifiedReason: string | null
}

const healthColumns = `
    h.last_success_at as lastSuccessAt,
    h.last_failure_at as lastFailureAt,
    h.last_failure_reason as lastFailureReason,
    h.last_failure_detail as lastFailureDetail,
    h.quota_remaining as quotaRemaining,
    h.quota_limit as quotaLimit,
    h.quota_resets_at as quotaResetsAt,
    h.refresh_token_issued_at as refreshTokenIssuedAt,
    h.refresh_token_lifetime_ms as refreshTokenLifetimeMs,
    h.last_maintenance_at as lastMaintenanceAt,
    h.retry_after as retryAfter,
    h.notified_reason as notifiedReason
`

const connectionColumns = `
    case when cred.refresh_token_ciphertext is null then 0 else 1 end as hasRefreshToken,
    cred.created_at as connectedAt,
    cred.expires_at as tokenExpiresAt
`

/**
 * The revision a snapshot was read at, or null for an unguarded write. A guarded write is a
 * no-op once the credential has moved on (a reconnect replaced the grant), which is what stops
 * a slow background pass from recording yesterday's failure against today's connection. Every
 * write resolves whether it applied, so a caller whose guard lost can tell a skipped write
 * from a recorded observation instead of discovering it a tick later.
 */
function expectedRevision(value: number | null | undefined): number | null {
    if (value === undefined || value === null) return null
    if (!Number.isSafeInteger(value) || value < 1)
        throw new Error('expectedRevision must be a positive whole number')
    return value
}

function failureReason(value: string | null): StoredConnectionFailure['reason'] | null {
    return value === 'unauthorized' || value === 'quota' || value === 'unavailable' ? value : null
}

function toFailure(row: {
    readonly lastFailureAt: number | null
    readonly lastFailureReason: string | null
    readonly lastFailureDetail: string | null
}): StoredConnectionFailure | null {
    if (row.lastFailureAt === null) return null
    const reason = failureReason(row.lastFailureReason)
    if (reason === null) return null
    return { at: row.lastFailureAt, reason, detail: row.lastFailureDetail }
}

function toQuota(row: {
    readonly quotaRemaining: number | null
    readonly quotaLimit: number | null
    readonly quotaResetsAt: number | null
}): StoredConnectionQuota | null {
    if (row.quotaRemaining === null) return null
    return {
        remaining: row.quotaRemaining,
        limit: row.quotaLimit,
        resetsAt: row.quotaResetsAt,
    }
}

function toConnectionState(value: string): ConnectionHealthRecord['connectionState'] {
    if (value === 'reconnect_required' || value === 'revoked') return value
    return 'active'
}

export interface ConnectionHealthStoreOptions {
    readonly now?: () => number
}

export function createConnectionHealthStore(
    database: DatabaseHandle,
    options: ConnectionHealthStoreOptions = {}
) {
    const sql = database.sql
    const now = options.now ?? Date.now

    /**
     * Every channel of a workspace that reaches a platform, with its health. Channel visibility
     * is the caller's job: this store answers what is known, not who may read it.
     */
    const listWorkspaceStatement = sql.statement<HealthRow, [workspaceId: string]>(`
        select c.id as channelId,
               c.name as channelName,
               c.state as channelState,
               cred.id as credentialId,
               cred.workspace_id as workspaceId,
               cred.provider_id as providerId,
               cred.state as connectionState,
               ${connectionColumns},
               ${healthColumns}
        from channels c
        join publishers pub on pub.workspace_id = c.workspace_id and pub.channel_id = c.id
        join publisher_connections conn on conn.workspace_id = pub.workspace_id and conn.publisher_id = pub.id
        join publisher_credentials cred on cred.workspace_id = conn.workspace_id and cred.id = conn.credential_id
        left join publisher_credential_health h on h.credential_id = cred.id
        where c.workspace_id = ?1
        order by c.created_at, c.id
    `)

    const listProjectStatement = sql.statement<HealthRow, [projectId: string]>(`
        select c.id as channelId,
               c.name as channelName,
               c.state as channelState,
               cred.id as credentialId,
               cred.workspace_id as workspaceId,
               cred.provider_id as providerId,
               cred.state as connectionState,
               ${connectionColumns},
               ${healthColumns}
        from channels c
        join project_channel_attachments a on a.channel_id = c.id and a.project_id = ?1 and a.state = 'active'
        join publishers pub on pub.workspace_id = c.workspace_id and pub.channel_id = c.id
        join publisher_connections conn on conn.workspace_id = pub.workspace_id and conn.publisher_id = pub.id
        join publisher_credentials cred on cred.workspace_id = conn.workspace_id and cred.id = conn.credential_id
        left join publisher_credential_health h on h.credential_id = cred.id
        order by c.created_at, c.id
    `)

    const listChannelProjectsStatement = sql.statement<
        { readonly channelId: string; readonly projectId: string },
        [workspaceId: string]
    >(`
        select attachment.channel_id as channelId,
               attachment.project_id as projectId
        from project_channel_attachments attachment
        join channels c on c.id = attachment.channel_id
        where attachment.state = 'active'
          and c.workspace_id = ?1
        order by attachment.project_id
    `)

    const listChannelProjectsForCredentialStatement = sql.statement<
        ConnectionChannelProject,
        [credentialId: string]
    >(`
        select c.id as channelId,
               c.name as channelName,
               attachment.project_id as projectId
        from publisher_connections conn
        join publishers pub on pub.workspace_id = conn.workspace_id and pub.id = conn.publisher_id
        join channels c on c.workspace_id = pub.workspace_id and c.id = pub.channel_id
        join project_channel_attachments attachment
          on attachment.channel_id = c.id and attachment.state = 'active'
        where conn.credential_id = ?1
        order by c.id, attachment.project_id
    `)

    const listMaintenanceStatement = sql.statement<
        MaintenanceRow,
        [limit: number, offset: number]
    >(`
        select cred.id as credentialId,
               cred.workspace_id as workspaceId,
               cred.provider_id as providerId,
               coalesce(origin_actor.id, cred.connected_by_actor_id) as connectedByActorId,
               cred.revision as revision,
               (select visible.project_id
                from project_publisher_credential_contexts visible
                where visible.id = cred.id
                limit 1) as projectId,
               ${connectionColumns},
               h.last_success_at as lastSuccessAt,
               h.last_failure_at as lastFailureAt,
               h.last_failure_reason as lastFailureReason,
               h.last_failure_detail as lastFailureDetail,
               h.quota_remaining as quotaRemaining,
               h.quota_limit as quotaLimit,
               h.quota_resets_at as quotaResetsAt,
               h.refresh_token_issued_at as refreshTokenIssuedAt,
               h.refresh_token_lifetime_ms as refreshTokenLifetimeMs,
               h.last_maintenance_at as lastMaintenanceAt,
               h.retry_after as retryAfter,
               h.notified_reason as notifiedReason
        from publisher_credentials cred
        left join publisher_credential_health h on h.credential_id = cred.id
        left join actors connected_actor on connected_actor.id = cred.connected_by_actor_id
        left join actors origin_actor on origin_actor.id = connected_actor.origin_actor_id
        where cred.state = 'active'
        order by cred.created_at, cred.id
        limit ?1 offset ?2
    `)

    const countMaintenanceStatement = sql.statement<{ readonly total: number }, []>(`
        select count(*) as total
        from publisher_credentials cred
        where cred.state = 'active'
    `)

    // Credentials that left the active maintenance candidates by being marked
    // reconnect-required, whose reconnect alert has not been delivered yet. The reason
    // literal is the runtime's attention key for a rejected credential (see
    // `connectionAttentionReason` in @postdot/core); the runtime rechecks it before
    // sending, so a future rename here only widens this scan, never duplicates an alert.
    const listReconnectStatement = sql.statement<MaintenanceRow, [limit: number, offset: number]>(
        `
        select cred.id as credentialId,
               cred.workspace_id as workspaceId,
               cred.provider_id as providerId,
               coalesce(origin_actor.id, cred.connected_by_actor_id) as connectedByActorId,
               cred.revision as revision,
               (select visible.project_id
                from project_publisher_credential_contexts visible
                where visible.id = cred.id
                limit 1) as projectId,
               ${connectionColumns},
               h.last_success_at as lastSuccessAt,
               h.last_failure_at as lastFailureAt,
               h.last_failure_reason as lastFailureReason,
               h.last_failure_detail as lastFailureDetail,
               h.quota_remaining as quotaRemaining,
               h.quota_limit as quotaLimit,
               h.quota_resets_at as quotaResetsAt,
               h.refresh_token_issued_at as refreshTokenIssuedAt,
               h.refresh_token_lifetime_ms as refreshTokenLifetimeMs,
               h.last_maintenance_at as lastMaintenanceAt,
               h.retry_after as retryAfter,
               h.notified_reason as notifiedReason
        from publisher_credentials cred
        left join publisher_credential_health h on h.credential_id = cred.id
        left join actors connected_actor on connected_actor.id = cred.connected_by_actor_id
        left join actors origin_actor on origin_actor.id = connected_actor.origin_actor_id
        where cred.state = 'reconnect_required'
          and (h.notified_reason is null or h.notified_reason <> 'reconnect_required')
        order by cred.created_at, cred.id
        limit ?1 offset ?2
    `
    )

    // The insert reads the workspace and provider from the credential, so a caller only has to
    // name the credential and the fact it observed.
    const recordSuccessStatement = sql.statement<
        { changes: number },
        [
            credentialId: string,
            at: number,
            quotaRemaining: number | null,
            quotaLimit: number | null,
            quotaResetsAt: number | null,
            expectedRevision: number | null,
        ]
    >(`
        insert into publisher_credential_health (
            credential_id, workspace_id, provider_id, last_success_at,
            quota_remaining, quota_limit, quota_resets_at, retry_after, updated_at
        )
        select cred.id, cred.workspace_id, cred.provider_id, ?2, cast(?3 as bigint), cast(?4 as bigint), cast(?5 as bigint), null, ?2
        from publisher_credentials cred
        where cred.id = ?1
          and (cast(?6 as bigint) is null or cred.revision = ?6)
        on conflict(credential_id) do update set
            last_success_at = excluded.last_success_at,
            quota_remaining = excluded.quota_remaining,
            quota_limit = excluded.quota_limit,
            quota_resets_at = excluded.quota_resets_at,
            retry_after = null,
            updated_at = excluded.updated_at
        where cast(?6 as bigint) is null
           or exists (
                select 1 from publisher_credentials current_cred
                where current_cred.id = ?1 and current_cred.revision = ?6
           )
    `)

    const recordFailureStatement = sql.statement<
        { changes: number },
        [
            credentialId: string,
            at: number,
            reason: string,
            detail: string | null,
            retryAfter: number | null,
            preserveRetryAfter: number,
            expectedRevision: number | null,
        ]
    >(`
        insert into publisher_credential_health (
            credential_id, workspace_id, provider_id, last_failure_at, last_failure_reason,
            last_failure_detail, retry_after, updated_at
        )
        select cred.id, cred.workspace_id, cred.provider_id, ?2, ?3, ?4, cast(?5 as bigint), ?2
        from publisher_credentials cred
        where cred.id = ?1
          and (cast(?7 as bigint) is null or cred.revision = ?7)
        on conflict(credential_id) do update set
            last_failure_at = excluded.last_failure_at,
            last_failure_reason = excluded.last_failure_reason,
            last_failure_detail = excluded.last_failure_detail,
            retry_after = case when ?6 = 1
                then publisher_credential_health.retry_after
                else excluded.retry_after end,
            updated_at = excluded.updated_at
        where cast(?7 as bigint) is null
           or exists (
                select 1 from publisher_credentials current_cred
                where current_cred.id = ?1 and current_cred.revision = ?7
           )
    `)

    const recordMaintenanceStatement = sql.statement<
        { changes: number },
        [
            credentialId: string,
            at: number,
            refreshTokenIssuedAt: number | null,
            refreshTokenLifetimeMs: number | null,
            expectedRevision: number | null,
        ]
    >(`
        insert into publisher_credential_health (
            credential_id, workspace_id, provider_id, last_maintenance_at,
            maintenance_failures, retry_after, refresh_token_issued_at,
            refresh_token_lifetime_ms, updated_at
        )
        select cred.id, cred.workspace_id, cred.provider_id, ?2, 0, null, cast(?3 as bigint), cast(?4 as bigint), ?2
        from publisher_credentials cred
        where cred.id = ?1
          and (cast(?5 as bigint) is null or cred.revision = ?5)
        on conflict(credential_id) do update set
            last_maintenance_at = excluded.last_maintenance_at,
            maintenance_failures = 0,
            retry_after = null,
            refresh_token_issued_at = coalesce(excluded.refresh_token_issued_at, publisher_credential_health.refresh_token_issued_at),
            refresh_token_lifetime_ms = coalesce(excluded.refresh_token_lifetime_ms, publisher_credential_health.refresh_token_lifetime_ms),
            updated_at = excluded.updated_at
        where cast(?5 as bigint) is null
           or exists (
                select 1 from publisher_credentials current_cred
                where current_cred.id = ?1 and current_cred.revision = ?5
           )
    `)

    const recordMaintenanceFailureStatement = sql.statement<
        { changes: number },
        [credentialId: string, at: number, retryAfter: number, expectedRevision: number | null]
    >(`
        insert into publisher_credential_health (
            credential_id, workspace_id, provider_id, last_maintenance_at,
            maintenance_failures, retry_after, updated_at
        )
        select cred.id, cred.workspace_id, cred.provider_id, ?2, 1, ?3, ?2
        from publisher_credentials cred
        where cred.id = ?1
          and (cast(?4 as bigint) is null or cred.revision = ?4)
        on conflict(credential_id) do update set
            last_maintenance_at = excluded.last_maintenance_at,
            maintenance_failures = publisher_credential_health.maintenance_failures + 1,
            retry_after = excluded.retry_after,
            updated_at = excluded.updated_at
        where cast(?4 as bigint) is null
           or exists (
                select 1 from publisher_credentials current_cred
                where current_cred.id = ?1 and current_cred.revision = ?4
           )
    `)

    // Upsert, not update: a credential warned about before anything else was ever recorded
    // has no health row yet, and an UPDATE would silently miss it, re-warning every tick.
    const markNotifiedStatement = sql.statement<
        { changes: number },
        [credentialId: string, at: number, reason: string, expectedRevision: number | null]
    >(`
        insert into publisher_credential_health (
            credential_id, workspace_id, provider_id, notified_at, notified_reason, updated_at
        )
        select cred.id, cred.workspace_id, cred.provider_id, ?2, ?3, ?2
        from publisher_credentials cred
        where cred.id = ?1
          and (cast(?4 as bigint) is null or cred.revision = ?4)
        on conflict(credential_id) do update set
            notified_at = excluded.notified_at,
            notified_reason = excluded.notified_reason,
            updated_at = excluded.updated_at
        where cast(?4 as bigint) is null
           or exists (
                select 1 from publisher_credentials current_cred
                where current_cred.id = ?1 and current_cred.revision = ?4
           )
    `)

    const clearNotificationStatement = sql.statement<
        { changes: number },
        [credentialId: string, expectedRevision: number | null]
    >(`
        update publisher_credential_health
        set notified_at = null,
            notified_reason = null
        where credential_id = ?1
          and notified_reason is not null
          and (cast(?2 as bigint) is null or exists (
                select 1 from publisher_credentials current_cred
                where current_cred.id = ?1 and current_cred.revision = ?2
           ))
    `)

    function toConnection(row: HealthRow, projectIds: readonly string[]): ConnectionHealthRecord {
        return {
            channelId: row.channelId,
            channelName: row.channelName,
            channelArchived: row.channelState === 'archived',
            projectIds,
            credentialId: row.credentialId,
            workspaceId: row.workspaceId,
            providerId: row.providerId,
            connectionState: toConnectionState(row.connectionState),
            hasRefreshToken: row.hasRefreshToken === 1,
            connectedAt: row.connectedAt,
            tokenExpiresAt: row.tokenExpiresAt,
            lastSuccessAt: row.lastSuccessAt,
            lastFailure: toFailure(row),
            quota: toQuota(row),
            refreshTokenIssuedAt: row.refreshTokenIssuedAt,
            refreshTokenLifetimeMs: row.refreshTokenLifetimeMs,
            lastMaintenanceAt: row.lastMaintenanceAt,
            retryAfter: row.retryAfter,
            notifiedReason: row.notifiedReason,
        }
    }

    function toMaintenance(row: MaintenanceRow): ConnectionMaintenanceRecord {
        return {
            credentialId: row.credentialId,
            workspaceId: row.workspaceId,
            providerId: row.providerId,
            projectId: row.projectId,
            connectedByActorId: row.connectedByActorId,
            revision: row.revision,
            hasRefreshToken: row.hasRefreshToken === 1,
            connectedAt: row.connectedAt,
            tokenExpiresAt: row.tokenExpiresAt,
            lastSuccessAt: row.lastSuccessAt,
            lastMaintenanceAt: row.lastMaintenanceAt,
            lastFailure: toFailure(row),
            quota: toQuota(row),
            refreshTokenIssuedAt: row.refreshTokenIssuedAt,
            refreshTokenLifetimeMs: row.refreshTokenLifetimeMs,
            retryAfter: row.retryAfter,
            notifiedReason: row.notifiedReason,
        }
    }

    return {
        async listWorkspaceConnectionHealth(
            workspaceId: string
        ): Promise<readonly ConnectionHealthRecord[]> {
            const id = requireNonBlank(workspaceId, 'workspaceId')
            const projectsByChannel = new Map<string, string[]>()
            for (const attachment of await listChannelProjectsStatement.all(id)) {
                const list = projectsByChannel.get(attachment.channelId)
                if (list === undefined)
                    projectsByChannel.set(attachment.channelId, [attachment.projectId])
                else list.push(attachment.projectId)
            }
            return (await listWorkspaceStatement.all(id)).map(row =>
                toConnection(row, projectsByChannel.get(row.channelId) ?? [])
            )
        },

        async listProjectConnectionHealth(
            projectId: string
        ): Promise<readonly ConnectionHealthRecord[]> {
            const id = requireNonBlank(projectId, 'projectId')
            return (await listProjectStatement.all(id)).map(row => toConnection(row, [id]))
        },

        /** Where a person would open the channel a credential serves, one row per project. */
        async listChannelProjectsForCredential(
            credentialId: string
        ): Promise<readonly ConnectionChannelProject[]> {
            return await listChannelProjectsForCredentialStatement.all(
                requireNonBlank(credentialId, 'credentialId')
            )
        },

        async listMaintenanceCandidates(
            limit = 500,
            offset = 0
        ): Promise<readonly ConnectionMaintenanceRecord[]> {
            if (!Number.isSafeInteger(limit) || limit <= 0) {
                throw new Error('Maintenance candidate limit must be a positive whole number')
            }
            if (!Number.isSafeInteger(offset) || offset < 0) {
                throw new Error('Maintenance candidate offset must be a non-negative whole number')
            }
            return (await listMaintenanceStatement.all(limit, offset)).map(toMaintenance)
        },

        /** How many credentials a maintenance pass could look at, for rotating windows. */
        async countMaintenanceCandidates(): Promise<number> {
            const [row] = await countMaintenanceStatement.all()
            return row?.total ?? 0
        },

        /**
         * Credentials marked reconnect-required whose reconnect alert is still undelivered.
         * They are invisible to the active maintenance candidates, so the runtime sweeps
         * this list each tick to retry alerts a failed delivery left pending.
         */
        async listReconnectCandidates(
            limit = 500,
            offset = 0
        ): Promise<readonly ConnectionMaintenanceRecord[]> {
            if (!Number.isSafeInteger(limit) || limit <= 0) {
                throw new Error('Reconnect candidate limit must be a positive whole number')
            }
            if (!Number.isSafeInteger(offset) || offset < 0) {
                throw new Error('Reconnect candidate offset must be a non-negative whole number')
            }
            return (await listReconnectStatement.all(limit, offset)).map(toMaintenance)
        },

        async recordConnectionSuccess(input: {
            readonly credentialId: string
            readonly at: number
            readonly quota?: StoredConnectionQuota | null
            readonly expectedRevision?: number | null
        }): Promise<boolean> {
            const result = await recordSuccessStatement.run(
                requireNonBlank(input.credentialId, 'credentialId'),
                requireTimestamp(input.at, 'at'),
                input.quota?.remaining ?? null,
                input.quota?.limit ?? null,
                input.quota?.resetsAt ?? null,
                expectedRevision(input.expectedRevision)
            )
            return result.changes === 1
        },

        async recordConnectionFailure(input: {
            readonly credentialId: string
            readonly at: number
            readonly reason: StoredConnectionFailure['reason']
            readonly detail: string | null
            /**
             * When the next maintenance attempt may run. `null` clears the clock;
             * `undefined` leaves the clock a failing maintenance pass set untouched, which is
             * what publication outcomes owe the job: they observe the connection, they do not
             * reschedule its renewal.
             */
            readonly retryAfter?: number | null
            readonly expectedRevision?: number | null
        }): Promise<boolean> {
            const result = await recordFailureStatement.run(
                requireNonBlank(input.credentialId, 'credentialId'),
                requireTimestamp(input.at, 'at'),
                input.reason,
                input.detail === null ? null : input.detail.slice(0, 300),
                input.retryAfter === undefined || input.retryAfter === null
                    ? null
                    : requireTimestamp(input.retryAfter, 'retryAfter'),
                input.retryAfter === undefined ? 1 : 0,
                expectedRevision(input.expectedRevision)
            )
            return result.changes === 1
        },

        async recordMaintenance(input: {
            readonly credentialId: string
            readonly at: number
            readonly refreshTokenIssuedAt?: number | null
            readonly refreshTokenLifetimeMs?: number | null
            readonly expectedRevision?: number | null
        }): Promise<boolean> {
            const result = await recordMaintenanceStatement.run(
                requireNonBlank(input.credentialId, 'credentialId'),
                requireTimestamp(input.at, 'at'),
                input.refreshTokenIssuedAt === undefined || input.refreshTokenIssuedAt === null
                    ? null
                    : requireTimestamp(input.refreshTokenIssuedAt, 'refreshTokenIssuedAt'),
                input.refreshTokenLifetimeMs ?? null,
                expectedRevision(input.expectedRevision)
            )
            return result.changes === 1
        },

        async recordMaintenanceFailure(input: {
            readonly credentialId: string
            readonly at: number
            readonly retryAfter: number
            readonly expectedRevision?: number | null
        }): Promise<boolean> {
            const result = await recordMaintenanceFailureStatement.run(
                requireNonBlank(input.credentialId, 'credentialId'),
                requireTimestamp(input.at, 'at'),
                requireTimestamp(input.retryAfter, 'retryAfter'),
                expectedRevision(input.expectedRevision)
            )
            return result.changes === 1
        },

        async markConnectionNotified(input: {
            readonly credentialId: string
            readonly at: number
            readonly reason: string
            readonly expectedRevision?: number | null
        }): Promise<boolean> {
            const result = await markNotifiedStatement.run(
                requireNonBlank(input.credentialId, 'credentialId'),
                requireTimestamp(input.at, 'at'),
                requireNonBlank(input.reason, 'reason'),
                expectedRevision(input.expectedRevision)
            )
            return result.changes === 1
        },

        /** Forgets the last alert so a connection that recovers can warn again later. */
        async clearConnectionNotification(
            credentialId: string,
            expectedRevisionValue?: number | null
        ): Promise<boolean> {
            const result = await clearNotificationStatement.run(
                requireNonBlank(credentialId, 'credentialId'),
                expectedRevision(expectedRevisionValue)
            )
            return result.changes === 1
        },

        /** The clock the store's own timestamps use; exposed so callers stay in one time frame. */
        now: () => requireTimestamp(now(), 'now'),
    }
}

export type ConnectionHealthStore = ReturnType<typeof createConnectionHealthStore>
