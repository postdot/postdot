import type { DatabaseHandle } from './client'

export interface AssistantChannelInstruction {
    readonly instruction: string
    readonly browserProfile: string
    readonly userId: string
    readonly createdByApiKeyId?: string | null
}

export interface AssistantDueEvent extends AssistantChannelInstruction {
    readonly eventId: string
    readonly projectId: string
    readonly channelId: string
    readonly publicationId: string
    readonly targetRevisionId: string
    readonly updatedAt: number
    readonly createdByApiKeyId: string | null
}

export function createAssistantDueStore({ sql }: DatabaseHandle, now = Date.now) {
    const read = sql.statement<
        AssistantChannelInstruction & { readonly createdByApiKeyId: string | null },
        [string, string]
    >(`
        select instruction, browser_profile as "browserProfile", user_id as "userId",
            created_by_api_key_id as "createdByApiKeyId"
        from assistant_channel_instructions where project_id = ?1 and channel_id = ?2
    `)
    const write = sql.statement<
        void,
        [string, string, string, string, string, number, string | null]
    >(`
        insert into assistant_channel_instructions
            (project_id, channel_id, user_id, instruction, browser_profile, updated_at,
             created_by_api_key_id)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        on conflict (project_id, channel_id) do update set
            user_id = excluded.user_id, instruction = excluded.instruction,
            browser_profile = excluded.browser_profile, updated_at = excluded.updated_at,
            created_by_api_key_id = excluded.created_by_api_key_id
    `)
    const remove = sql.statement<void, [string, string]>(`
        delete from assistant_channel_instructions where project_id = ?1 and channel_id = ?2
    `)
    const due = sql.statement<AssistantDueEvent, [number]>(`
        select e.id as "eventId", p.project_id as "projectId", i.channel_id as "channelId",
            p.id as "publicationId", p.target_revision_id as "targetRevisionId",
            i.user_id as "userId", i.instruction, i.browser_profile as "browserProfile",
            i.updated_at as "updatedAt", i.created_by_api_key_id as "createdByApiKeyId"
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
            active: number
        },
        [string, string, number]
    >(`
        select p.project_id as "projectId", p.channel_id as "channelId",
            p.id as "publicationId",
            i.browser_profile as "browserProfile",
            i.created_by_api_key_id as "createdByApiKeyId",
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
    return {
        read: (projectId: string, channelId: string) => read.get(projectId, channelId),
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
                    value.createdByApiKeyId ?? null
                )
        },
        due: () => due.all(now()),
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
        run: (userId: string, conversationId: string) => run.get(userId, conversationId, now()),
    }
}

export type AssistantDueStore = ReturnType<typeof createAssistantDueStore>
