import { randomUUID } from 'node:crypto'

import type { AssistantBrowserAutonomyMode } from '@postdot/core'

import type { DatabaseHandle } from './client'

export interface AssistantChannelInstruction {
    readonly instruction: string
    readonly browserProfile: string
    readonly userId: string
    readonly createdByApiKeyId?: string | null
    readonly autonomyMode?: AssistantBrowserAutonomyMode
    readonly allowedDomains?: readonly string[]
}

export interface AssistantChannelInstructionRecord {
    readonly instruction: string
    readonly browserProfile: string
    readonly userId: string
    readonly createdByApiKeyId: string | null
    readonly autonomyMode: AssistantBrowserAutonomyMode
    readonly allowedDomains: readonly string[]
}

export interface AssistantDueEvent extends AssistantChannelInstructionRecord {
    readonly eventId: string
    readonly projectId: string
    readonly channelId: string
    readonly publicationId: string
    readonly targetRevisionId: string
    readonly updatedAt: number
}

/**
 * The durable lifecycle of one scheduled browser run.
 *
 * A run is claimed before its conversation exists (`claiming`), so a restart can
 * finish the claim without creating a second conversation. Only a `claiming` run
 * is retried automatically: no assistant turn ever started, and the conversation
 * id is fixed. A `running` run that stopped uncleanly becomes `needs_attention`
 * because the site may already have received a click, submit or upload, and the
 * durable harness would resume model and browser work against a lost session.
 * `completed` and `failed` are terminal: the publication stays in Studio for a
 * person to record, retry or reschedule.
 */
export type AssistantDueRunState =
    | 'claiming'
    | 'running'
    | 'completed'
    | 'needs_attention'
    | 'failed'

export type AssistantDueRunReason =
    | 'submit_uncertain'
    | 'run_interrupted'
    | 'attempts_exhausted'
    | 'start_failed'
    | 'not_published'
    | 'stopped'
    | 'upgrade_uncertain'
    | 'browser_signed_out'

/** Time-bounded ownership of one run, renewed by the leader that drives it. */
export interface AssistantDueLease {
    readonly owner: string
    readonly until: number
}

export interface AssistantDueRunRecord {
    readonly eventId: string
    readonly userId: string
    readonly conversationId: string
    readonly publicationId: string
    readonly state: AssistantDueRunState
    readonly attempts: number
    readonly submitStartedAt: number | null
    readonly reason: string | null
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: number | null
}

/** A run whose lease expired: its server stopped before it reached a terminal state. */
export interface AssistantDueRecoverableRun extends AssistantDueRunRecord {
    readonly state: 'claiming' | 'running'
}

export interface AssistantBrowserUploadAuditInput {
    readonly projectId: string
    readonly userId: string
    readonly mediaId: string
    readonly fileName: string
    readonly mimeType: string
    readonly bytes: number
    readonly origin: string
    readonly profile: string
    readonly conversationId: string
    readonly publicationId?: string
}

function parseAutonomyMode(value: string | null | undefined): AssistantBrowserAutonomyMode {
    return value === 'autonomous' ? 'autonomous' : 'confirm'
}

/** An unknown state is never treated as retryable. */
function parseRunState(value: string | null | undefined): AssistantDueRunState {
    return value === 'claiming' ||
        value === 'running' ||
        value === 'completed' ||
        value === 'failed'
        ? value
        : 'needs_attention'
}

function parseAllowedDomains(value: string | null | undefined): readonly string[] {
    if (!value) return []
    try {
        const parsed: unknown = JSON.parse(value)
        if (!Array.isArray(parsed)) return []
        return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
    } catch {
        return []
    }
}

/**
 * The publication slice one run is allowed to act on, written once so the read
 * path and the browser admission check cannot disagree about eligibility.
 *
 * `run` addresses the run row (`r`), which the surrounding statement provides:
 * the read selects it, the admission updates it, and both correlate the slice to
 * it. `at` is the SQL parameter carrying the current time.
 */
function publicationSlice(run: string) {
    const tables = `
            join publications p on p.id = ${run}.publication_id
            join posts post on post.project_id = p.project_id and post.id = p.post_id
            join channels c on c.id = p.channel_id
            join project_channel_attachments a on a.project_id = p.project_id
                and a.channel_id = p.channel_id
            left join channel_managers m on m.channel_id = c.id
            left join assistant_channel_instructions i
                on i.project_id = p.project_id and i.channel_id = p.channel_id
            left join "apikey" k on k.id = i.created_by_api_key_id`
    return {
        /** Appended to a statement that already selected the run row. */
        joins: `
            join audit_events e on e.id = ${run}.event_id${tables}`,
        /** A slice of its own, correlated to the run row in the outer statement. */
        from: `
            from audit_events e${tables}`,
        /** The publication still needs exactly this turn, with access still granted. */
        eligible: (at: string) => `
            e.id = ${run}.event_id
            and p.state = 'scheduled' and p.delivery_mode = 'manual'
            and p.review_state = 'compatible'
            and e.correlation_id = cast(p.scheduled_at as text)
            and p.target_revision_id = ${run}.target_revision_id
            and i.user_id = ${run}.user_id
            and i.updated_at = ${run}.instruction_updated_at
            and c.state = 'active' and c.execution_mode = 'manual'
            and m.project_id = p.project_id and a.state = 'active'
            and post.deleted_at is null
            and not exists (select 1 from resource_lifecycles l
                where l.kind = 'project' and l.resource_id = p.project_id
                  and l.state <> 'active')
            and (
                i.created_by_api_key_id is null
                or (
                    k.id is not null
                    and k.reference_id = i.user_id
                    and coalesce(k.enabled, 1) <> 0
                    and (k.expires_at is null or k.expires_at > ${at})
                )
            )`,
    }
}

export function createAssistantDueStore({ sql }: DatabaseHandle, now = Date.now) {
    const read = sql.statement<
        {
            readonly instruction: string
            readonly browserProfile: string
            readonly userId: string
            readonly createdByApiKeyId: string | null
            readonly autonomyMode: string
            readonly allowedDomainsJson: string
        },
        [string, string]
    >(`
        select instruction, browser_profile as "browserProfile", user_id as "userId",
            created_by_api_key_id as "createdByApiKeyId",
            autonomy_mode as "autonomyMode",
            allowed_domains_json as "allowedDomainsJson"
        from assistant_channel_instructions where project_id = ?1 and channel_id = ?2
    `)
    const write = sql.statement<
        void,
        [string, string, string, string, string, number, string | null, string, string]
    >(`
        insert into assistant_channel_instructions
            (project_id, channel_id, user_id, instruction, browser_profile, updated_at,
             created_by_api_key_id, autonomy_mode, allowed_domains_json)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        on conflict (project_id, channel_id) do update set
            user_id = excluded.user_id, instruction = excluded.instruction,
            browser_profile = excluded.browser_profile, updated_at = excluded.updated_at,
            created_by_api_key_id = excluded.created_by_api_key_id,
            autonomy_mode = excluded.autonomy_mode,
            allowed_domains_json = excluded.allowed_domains_json
    `)
    const remove = sql.statement<void, [string, string]>(`
        delete from assistant_channel_instructions where project_id = ?1 and channel_id = ?2
    `)
    const due = sql.statement<
        {
            readonly eventId: string
            readonly projectId: string
            readonly channelId: string
            readonly publicationId: string
            readonly targetRevisionId: string
            readonly userId: string
            readonly instruction: string
            readonly browserProfile: string
            readonly updatedAt: number
            readonly createdByApiKeyId: string | null
            readonly autonomyMode: string
            readonly allowedDomainsJson: string
        },
        [number]
    >(`
        select e.id as "eventId", p.project_id as "projectId", i.channel_id as "channelId",
            p.id as "publicationId", p.target_revision_id as "targetRevisionId",
            i.user_id as "userId", i.instruction, i.browser_profile as "browserProfile",
            i.updated_at as "updatedAt", i.created_by_api_key_id as "createdByApiKeyId",
            i.autonomy_mode as "autonomyMode", i.allowed_domains_json as "allowedDomainsJson"
        from assistant_channel_instructions i
        join publications p on p.project_id = i.project_id and p.channel_id = i.channel_id
        join audit_events e on e.project_id = p.project_id and e.entity_id = p.id
        join channels c on c.id = i.channel_id
        join channel_managers m on m.channel_id = c.id and m.project_id = i.project_id
        join project_channel_attachments a on a.project_id = p.project_id
            and a.channel_id = p.channel_id and a.state = 'active'
        left join assistant_due_runs r on r.event_id = e.id
        left join "apikey" k on k.id = i.created_by_api_key_id
        where e.action = 'publication.due' and e.entity_type = 'publication'
          and e.created_at >= i.updated_at
          and e.correlation_id = cast(p.scheduled_at as text)
          and c.state = 'active' and c.execution_mode = 'manual'
          and p.state = 'scheduled' and p.delivery_mode = 'manual'
          and p.review_state = 'compatible'
          and r.event_id is null
          and (
              i.created_by_api_key_id is null
              or (
                  k.id is not null
                  and k.reference_id = i.user_id
                  and coalesce(k.enabled, 1) <> 0
                  and (k.expires_at is null or k.expires_at > ?1)
              )
          )
        order by e.sequence
        limit 10
    `)
    const pending = sql.statement<
        {
            readonly eventId: string
            readonly projectId: string
            readonly channelId: string
            readonly publicationId: string
            readonly targetRevisionId: string
            readonly userId: string
            readonly instruction: string
            readonly browserProfile: string
            readonly updatedAt: number
            readonly createdByApiKeyId: string | null
            readonly autonomyMode: string
            readonly allowedDomainsJson: string
        },
        [string, string, number]
    >(`
        select e.id as "eventId", p.project_id as "projectId", i.channel_id as "channelId",
            p.id as "publicationId", p.target_revision_id as "targetRevisionId",
            i.user_id as "userId", i.instruction, i.browser_profile as "browserProfile",
            i.updated_at as "updatedAt", i.created_by_api_key_id as "createdByApiKeyId",
            i.autonomy_mode as "autonomyMode", i.allowed_domains_json as "allowedDomainsJson"
        from assistant_due_runs r
        join audit_events e on e.id = r.event_id
        join publications p on p.id = r.publication_id
        join posts post on post.project_id = p.project_id and post.id = p.post_id
        join assistant_channel_instructions i
            on i.project_id = p.project_id and i.channel_id = p.channel_id
        join channels c on c.id = i.channel_id
        join channel_managers m on m.channel_id = c.id and m.project_id = p.project_id
        join project_channel_attachments a on a.project_id = p.project_id
            and a.channel_id = p.channel_id and a.state = 'active'
        left join "apikey" k on k.id = i.created_by_api_key_id
        where r.event_id = ?1 and r.conversation_id = ?2
          and e.action = 'publication.due' and e.entity_type = 'publication'
          and e.created_at >= i.updated_at
          and e.correlation_id = cast(p.scheduled_at as text)
          and c.state = 'active' and c.execution_mode = 'manual'
          and p.state = 'scheduled' and p.delivery_mode = 'manual'
          and p.review_state = 'compatible'
          and p.target_revision_id = r.target_revision_id
          and i.updated_at = r.instruction_updated_at
          and m.project_id = p.project_id and a.state = 'active'
          and post.deleted_at is null
          and not exists (select 1 from resource_lifecycles l
              where l.kind = 'project' and l.resource_id = p.project_id
                and l.state <> 'active')
          and (
              i.created_by_api_key_id is null
              or (
                  k.id is not null
                  and k.reference_id = i.user_id
                  and coalesce(k.enabled, 1) <> 0
                  and (k.expires_at is null or k.expires_at > ?3)
              )
          )
    `)
    const claim = sql.statement<
        { changes: number },
        [string, string, string, string, string, number, string, number, number]
    >(`
        insert into assistant_due_runs
            (event_id, user_id, conversation_id, publication_id,
             target_revision_id, instruction_updated_at,
             state, attempts, lease_owner, lease_expires_at, updated_at, reason)
        values (?1, ?2, ?3, ?4, ?5, ?6, 'claiming', 1, ?7, ?8, ?9, null)
        on conflict (event_id) do nothing
    `)
    const recoverable = sql.statement<
        {
            readonly eventId: string
            readonly userId: string
            readonly conversationId: string
            readonly publicationId: string
            readonly state: string
            readonly attempts: number
            readonly submitStartedAt: number | null
            readonly reason: string | null
            readonly leaseOwner: string | null
            readonly leaseExpiresAt: number | null
        },
        [number]
    >(`
        select event_id as "eventId", user_id as "userId",
            conversation_id as "conversationId", publication_id as "publicationId",
            state, attempts, submit_started_at as "submitStartedAt", reason,
            lease_owner as "leaseOwner", lease_expires_at as "leaseExpiresAt"
        from assistant_due_runs
        where state in ('claiming', 'running')
          and (lease_expires_at is null or lease_expires_at <= ?1)
        order by updated_at, event_id
        limit 20
    `)
    /**
     * Takes over one stale claim and counts the attempt, so a server that cannot
     * admit the turn leaves it to a later pass instead of losing it. The attempt
     * cap lives here: no takeover can spend more than `maxAttempts`.
     */
    const takeover = sql.statement<
        { changes: number },
        [string, string, string, number, number, number]
    >(`
        update assistant_due_runs
        set lease_owner = ?3, lease_expires_at = ?4, updated_at = ?5,
            attempts = attempts + 1
        where event_id = ?1 and conversation_id = ?2 and state = 'claiming'
          and (lease_expires_at is null or lease_expires_at <= ?5)
          and attempts < ?6
    `)
    /**
     * Admits the turn. Fenced by the lease holder, so a server whose ownership was
     * replaced cannot drive the row it lost.
     */
    const begin = sql.statement<{ changes: number }, [string, string, number]>(`
        update assistant_due_runs
        set state = 'running', updated_at = ?3
        where conversation_id = ?1 and state = 'claiming' and lease_owner = ?2
          and lease_expires_at is not null and lease_expires_at > ?3
    `)
    // Only a lease that is still live renews. A deferred claim has an expired
    // lease by design, so the leader heartbeat must not revive it: recovery
    // picks it up in the same pass instead of leaving it stranded.
    const heartbeat = sql.statement<void, [string, number, number]>(`
        update assistant_due_runs set lease_expires_at = ?2
        where lease_owner = ?1 and state in ('claiming', 'running')
          and lease_expires_at is not null and lease_expires_at > ?3
    `)
    const slice = publicationSlice('r')
    /**
     * The last check before a side-effecting browser action reaches the site.
     *
     * It records the boundary and verifies, in one statement, everything the
     * dispatch depends on: this server holds the lease, the lease is still live,
     * and the publication still needs exactly this turn. A run that crossed this
     * boundary is never resumed or dispatched again.
     */
    const admit = sql.statement<{ changes: number }, [string, string, number]>(`
        update assistant_due_runs as r
        set submit_started_at = coalesce(submit_started_at, ?3), updated_at = ?3
        where r.conversation_id = ?1 and r.state in ('claiming', 'running')
          and r.lease_owner = ?2
          and r.lease_expires_at is not null and r.lease_expires_at > ?3
          and exists (select 1 ${slice.from} where ${slice.eligible('?3')})
    `)
    /** Owner-fenced settlement of a run the live process still owns. */
    const settle = sql.statement<
        { changes: number },
        [string, string, string, string | null, number]
    >(`
        update assistant_due_runs
        set state = ?3, reason = ?4, lease_owner = null, lease_expires_at = null,
            updated_at = ?5
        where conversation_id = ?1 and lease_owner = ?2
          and state in ('claiming', 'running')
    `)
    /**
     * Defers a claim this server could not admit, keeping its conversation id and
     * spent attempts so the next pass resumes the same conversation. Deleting the
     * claim instead would hand the event a fresh conversation and reset attempts.
     */
    const defer = sql.statement<{ changes: number }, [string, string, number]>(`
        update assistant_due_runs
        set state = 'claiming', lease_expires_at = ?3, updated_at = ?3
        where conversation_id = ?1 and lease_owner = ?2
          and state in ('claiming', 'running')
    `)
    /**
     * Applies a recovery decision to what recovery actually read: the same run, in
     * the state, attempt, owner and at the boundary it observed, with a lease that
     * has not been renewed. A run that recorded a site action after that read no
     * longer matches, so it is never settled as interrupted.
     */
    const attend = sql.statement<
        { changes: number },
        [
            string,
            string,
            string,
            number,
            string | null,
            number | null,
            string,
            string | null,
            number,
        ]
    >(`
        update assistant_due_runs
        set state = ?7, reason = ?8, lease_owner = null, lease_expires_at = null,
            updated_at = ?9
        where event_id = ?1 and conversation_id = ?2 and state = ?3 and attempts = ?4
          and lease_owner is not distinct from ?5
          and submit_started_at is not distinct from ?6
          and (lease_expires_at is null or lease_expires_at <= ?9)
    `)
    const run = sql.statement<
        {
            projectId: string
            channelId: string
            publicationId: string
            browserProfile: string | null
            createdByApiKeyId: string | null
            autonomyMode: string | null
            allowedDomainsJson: string | null
            active: number
            state: string
            attempts: number
            submitStartedAt: number | null
            reason: string | null
            leaseOwner: string | null
            leaseExpiresAt: number | null
        },
        [string, string, number]
    >(`
        select p.project_id as "projectId", p.channel_id as "channelId",
            p.id as "publicationId",
            i.browser_profile as "browserProfile",
            i.created_by_api_key_id as "createdByApiKeyId",
            i.autonomy_mode as "autonomyMode",
            i.allowed_domains_json as "allowedDomainsJson",
            r.state as state, r.attempts as attempts,
            r.submit_started_at as "submitStartedAt", r.reason as reason,
            r.lease_owner as "leaseOwner",
            r.lease_expires_at as "leaseExpiresAt",
            case when r.state in ('claiming', 'running')
                      and ${slice.eligible('?3')}
                then 1 else 0 end as active
        from assistant_due_runs r
        ${slice.joins}
        where r.user_id = ?1 and r.conversation_id = ?2
    `)
    const findActor = sql.statement<{ readonly id: string }, [string, string]>(`
        select id from actors
        where project_id = ?1 and subject_id = ?2 and kind in ('human', 'agent', 'api_token')
        order by created_at, id
        limit 1
    `)
    const readUserName = sql.statement<{ readonly name: string | null }, [string]>(`
        select name from "user" where id = ?1 limit 1
    `)
    const insertActor = sql.statement<void, [string, string, string, string, number, number]>(`
        insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
        values (?1, ?2, 'human', ?3, ?4, ?5, ?6)
    `)
    const insertAuditEvent = sql.statement<
        void,
        [string, string, string, string, string, string, string, number]
    >(`
        insert into audit_events
            (id, project_id, actor_id, action, entity_type, entity_id, metadata_json, created_at)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
    `)
    return {
        async read(
            projectId: string,
            channelId: string
        ): Promise<AssistantChannelInstructionRecord | undefined> {
            const row = await read.get(projectId, channelId)
            if (!row) return undefined
            return {
                instruction: row.instruction,
                browserProfile: row.browserProfile,
                userId: row.userId,
                createdByApiKeyId: row.createdByApiKeyId,
                autonomyMode: parseAutonomyMode(row.autonomyMode),
                allowedDomains: parseAllowedDomains(row.allowedDomainsJson),
            }
        },
        async save(
            projectId: string,
            channelId: string,
            value: AssistantChannelInstruction | null
        ) {
            if (value === null) await remove.run(projectId, channelId)
            else
                await write.run(
                    projectId,
                    channelId,
                    value.userId,
                    value.instruction,
                    value.browserProfile,
                    now(),
                    value.createdByApiKeyId ?? null,
                    parseAutonomyMode(value.autonomyMode),
                    JSON.stringify([...(value.allowedDomains ?? [])])
                )
        },
        async due(): Promise<AssistantDueEvent[]> {
            const rows = await due.all(now())
            return rows.map(row => ({
                eventId: row.eventId,
                projectId: row.projectId,
                channelId: row.channelId,
                publicationId: row.publicationId,
                targetRevisionId: row.targetRevisionId,
                userId: row.userId,
                instruction: row.instruction,
                browserProfile: row.browserProfile,
                updatedAt: row.updatedAt,
                createdByApiKeyId: row.createdByApiKeyId,
                autonomyMode: parseAutonomyMode(row.autonomyMode),
                allowedDomains: parseAllowedDomains(row.allowedDomainsJson),
            }))
        },
        async claim(event: AssistantDueEvent, conversationId: string, lease: AssistantDueLease) {
            const result = await claim.run(
                event.eventId,
                event.userId,
                conversationId,
                event.publicationId,
                event.targetRevisionId,
                event.updatedAt,
                lease.owner,
                lease.until,
                now()
            )
            return result.changes > 0
        },
        /** The event still needs this run: the publication is unchanged and still due. */
        async pendingEvent(
            eventId: string,
            conversationId: string
        ): Promise<AssistantDueEvent | undefined> {
            const row = await pending.get(eventId, conversationId, now())
            if (!row) return undefined
            return {
                eventId: row.eventId,
                projectId: row.projectId,
                channelId: row.channelId,
                publicationId: row.publicationId,
                targetRevisionId: row.targetRevisionId,
                userId: row.userId,
                instruction: row.instruction,
                browserProfile: row.browserProfile,
                updatedAt: row.updatedAt,
                createdByApiKeyId: row.createdByApiKeyId,
                autonomyMode: parseAutonomyMode(row.autonomyMode),
                allowedDomains: parseAllowedDomains(row.allowedDomainsJson),
            }
        },
        async recoverable(): Promise<AssistantDueRecoverableRun[]> {
            const rows = await recoverable.all(now())
            return rows.map(row => ({
                eventId: row.eventId,
                userId: row.userId,
                conversationId: row.conversationId,
                publicationId: row.publicationId,
                state: row.state === 'claiming' ? ('claiming' as const) : ('running' as const),
                attempts: row.attempts,
                submitStartedAt: row.submitStartedAt,
                reason: row.reason,
                leaseOwner: row.leaseOwner,
                leaseExpiresAt: row.leaseExpiresAt,
            }))
        },
        /**
         * Takes over one stale claim, so only one server resumes it. The attempt cap
         * is part of the update: a run that already spent its budget is left for
         * recovery to retire.
         */
        async takeOver(
            run: AssistantDueRecoverableRun,
            lease: AssistantDueLease,
            maxAttempts: number
        ) {
            const result = await takeover.run(
                run.eventId,
                run.conversationId,
                lease.owner,
                lease.until,
                now(),
                maxAttempts
            )
            return result.changes > 0
        },
        /** Admits the turn for the lease holder that won the claim. */
        async begin(conversationId: string, owner: string) {
            const result = await begin.run(conversationId, owner, now())
            return result.changes > 0
        },
        heartbeat: (owner: string, until: number) => heartbeat.run(owner, until, now()),
        /**
         * Graceful stop: let the next leader reconcile without waiting for the
         * lease. Live leases expire at once; already expired ones stay expired.
         */
        expireLeases: (owner: string) => heartbeat.run(owner, now(), now()),
        /**
         * Records that a side-effecting browser action is about to reach the site and
         * returns whether this server may send it. Owner, live lease and publication
         * eligibility are checked in the same statement that records the boundary, so
         * no action is dispatched on a run that recovery may already have decided.
         */
        async admitBrowserAction(conversationId: string, owner: string): Promise<boolean> {
            const result = await admit.run(conversationId, owner, now())
            return result.changes > 0
        },
        /** Defers a claim this server could not admit, keeping its conversation and attempts. */
        async defer(conversationId: string, owner: string): Promise<boolean> {
            const result = await defer.run(conversationId, owner, now())
            return result.changes > 0
        },
        async complete(conversationId: string, owner: string): Promise<boolean> {
            const result = await settle.run(conversationId, owner, 'completed', null, now())
            return result.changes > 0
        },
        async failed(
            conversationId: string,
            owner: string,
            reason: AssistantDueRunReason
        ): Promise<boolean> {
            const result = await settle.run(conversationId, owner, 'failed', reason, now())
            return result.changes > 0
        },
        async needsAttention(
            conversationId: string,
            owner: string,
            reason: AssistantDueRunReason
        ): Promise<boolean> {
            const result = await settle.run(conversationId, owner, 'needs_attention', reason, now())
            return result.changes > 0
        },
        /**
         * Applies a recovery decision to exactly what recovery read. A renewed lease,
         * a takeover, or a site action recorded after that read leaves the row
         * untouched, so two leaders never disagree and an in-flight action is never
         * settled as an interruption.
         */
        async attendStale(
            run: AssistantDueRecoverableRun,
            state: Extract<AssistantDueRunState, 'completed' | 'needs_attention'>,
            reason: AssistantDueRunReason | null
        ) {
            const result = await attend.run(
                run.eventId,
                run.conversationId,
                run.state,
                run.attempts,
                run.leaseOwner,
                run.submitStartedAt,
                state,
                reason,
                now()
            )
            return result.changes > 0
        },
        async run(userId: string, conversationId: string) {
            const row = await run.get(userId, conversationId, now())
            if (!row) return undefined
            return {
                projectId: row.projectId,
                channelId: row.channelId,
                publicationId: row.publicationId,
                browserProfile: row.browserProfile,
                createdByApiKeyId: row.createdByApiKeyId,
                autonomyMode: parseAutonomyMode(row.autonomyMode),
                allowedDomains: parseAllowedDomains(row.allowedDomainsJson),
                active: row.active,
                state: parseRunState(row.state),
                attempts: row.attempts,
                submitStartedAt: row.submitStartedAt,
                reason: row.reason,
                leaseOwner: row.leaseOwner,
                leaseExpiresAt: row.leaseExpiresAt,
            }
        },
        async recordBrowserUploadAudit(entry: AssistantBrowserUploadAuditInput): Promise<void> {
            const timestamp = now()
            let actor = await findActor.get(entry.projectId, entry.userId)
            if (!actor) {
                const userRow = await readUserName.get(entry.userId)
                const displayName = userRow?.name?.trim() || 'Member'
                const actorId = randomUUID()
                await insertActor.run(
                    actorId,
                    entry.projectId,
                    entry.userId,
                    displayName,
                    timestamp,
                    timestamp
                )
                actor = { id: actorId }
            }
            // Metadata only: never include file content, page text, or typed input.
            const metadata = {
                fileName: entry.fileName,
                mimeType: entry.mimeType,
                bytes: entry.bytes,
                origin: entry.origin,
                profile: entry.profile,
                conversationId: entry.conversationId,
                ...(entry.publicationId !== undefined
                    ? { publicationId: entry.publicationId }
                    : {}),
            }
            await insertAuditEvent.run(
                randomUUID(),
                entry.projectId,
                actor.id,
                'assistant.browser.upload',
                'media_asset',
                entry.mediaId,
                JSON.stringify(metadata),
                timestamp
            )
        },
    }
}

export type AssistantDueStore = ReturnType<typeof createAssistantDueStore>
