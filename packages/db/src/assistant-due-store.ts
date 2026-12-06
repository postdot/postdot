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
    const claim = sql.statement<
        { changes: number },
        [string, string, string, string, string, number]
    >(`
        insert into assistant_due_runs
            (event_id, user_id, conversation_id, publication_id,
             target_revision_id, instruction_updated_at)
        values (?1, ?2, ?3, ?4, ?5, ?6)
        on conflict (event_id) do nothing
    `)
    const unclaim = sql.statement<void, [string, string]>(`
        delete from assistant_due_runs where event_id = ?1 and conversation_id = ?2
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
        },
        [string, string, number]
    >(`
        select p.project_id as "projectId", p.channel_id as "channelId",
            p.id as "publicationId",
            i.browser_profile as "browserProfile",
            i.created_by_api_key_id as "createdByApiKeyId",
            i.autonomy_mode as "autonomyMode",
            i.allowed_domains_json as "allowedDomainsJson",
            case when p.state = 'scheduled' and p.delivery_mode = 'manual'
                      and p.review_state = 'compatible'
                      and e.correlation_id = cast(p.scheduled_at as text)
                      and p.target_revision_id = r.target_revision_id
                      and i.user_id = r.user_id and i.updated_at = r.instruction_updated_at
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
                              and (k.expires_at is null or k.expires_at > ?3)
                          )
                      )
                then 1 else 0 end as active
        from assistant_due_runs r
        join audit_events e on e.id = r.event_id
        join publications p on p.id = r.publication_id
        join posts post on post.project_id = p.project_id and post.id = p.post_id
        join channels c on c.id = p.channel_id
        join project_channel_attachments a on a.project_id = p.project_id
            and a.channel_id = p.channel_id
        left join channel_managers m on m.channel_id = c.id
        left join assistant_channel_instructions i
            on i.project_id = p.project_id and i.channel_id = p.channel_id
        left join "apikey" k on k.id = i.created_by_api_key_id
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
        async claim(event: AssistantDueEvent, conversationId: string) {
            const result = await claim.run(
                event.eventId,
                event.userId,
                conversationId,
                event.publicationId,
                event.targetRevisionId,
                event.updatedAt
            )
            return result.changes > 0
        },
        unclaim: (eventId: string, conversationId: string) => unclaim.run(eventId, conversationId),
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
