import { createAccessStore } from './access-store'
import { searchableText, searchExcerpt, searchMatchQuery } from './assistant-search-text'
import type { DatabaseHandle } from './client'
import { sharedAudienceSql, sharedViewerProjectIds } from './shared-assistant-audience'
import {
    sharedActorHasCapability,
    type SharedAssistantActor,
    type SharedAssistantScope,
} from './shared-assistant-conversation-store'
import { jsonGroupArrayTextSql } from './sql/dialect'

/** A committed message of a shared transcript, as the admission step writes it. */
export interface SharedSearchMessage {
    readonly conversationId: string
    readonly position: number
    readonly role: 'user' | 'assistant'
    readonly messageId: string
    readonly text: string
}

/**
 * A conversation narrowed to private keeps no shared scope, so a result names that instead of
 * attributing the history to a project the reader is no longer in.
 */
export type SharedSearchScope = SharedAssistantScope | { readonly kind: 'private' }

export interface SharedSearchHit {
    readonly id: string
    readonly title: string
    /** The current scope of a conversation the viewer is allowed to read whole. */
    readonly scope: SharedSearchScope
    /** The stable anchor of the matched message, or null for a title-only match. */
    readonly messageId: string | null
    readonly position: number | null
    readonly snippet: string | null
}

export interface SharedSearchFilters {
    /** Restrict to conversations whose project set contains this project. */
    readonly projectId?: string
    /** Restrict to conversations that used this channel. */
    readonly channelId?: string
    readonly limit?: number
}

type HitRow = {
    readonly id: string
    readonly title: string
    readonly scopeKind: 'project' | 'channel' | 'cross_project' | 'private'
    readonly projectId: string | null
    readonly channelId: string | null
    readonly crossProjects: string | null
    readonly messageId: string | null
    readonly position: number | null
    readonly text: string | null
}

const defaultLimit = 30
const maximumLimit = 100

/**
 * Scope-aware search over shared Assistant conversations (SPEC-021 step 4).
 *
 * The viewer's live project access and the authenticated key's project ceiling are bound into
 * the statement, and the audience predicate runs inside it, so ranking, the limit, the snippet
 * and the row count are all computed after exclusion. An unauthorized conversation cannot
 * change a result or reveal that it exists.
 *
 * Rows are written where a message is committed and removed with the transcript they quote.
 * There is no backfill, so an interrupted indexer cannot restore erased text.
 */
export function createSharedAssistantSearchStore(database: DatabaseHandle) {
    const { sql } = database
    const postgres = sql.dialect === 'postgres'
    const access = createAccessStore(database)

    const audience = (projectFilter: string, channelFilter: string) =>
        sharedAudienceSql(postgres ? 'postgres' : 'sqlite', {
            viewer: '?1',
            projects: '?2',
            projectFilter,
            channelFilter,
        })

    const currentScope = (column: 'scope_kind' | 'project_id' | 'channel_id') =>
        `(select s.${column} from assistant_shared_scopes s
            where s.conversation_id = c.id order by s.position desc limit 1)`

    const scopeColumns = `${currentScope('scope_kind')} as "scopeKind",
        ${currentScope('project_id')} as "projectId",
        ${currentScope('channel_id')} as "channelId",
        (select ${jsonGroupArrayTextSql(sql.dialect, 'sp.project_id')}
            from assistant_shared_scope_projects sp
            where sp.conversation_id = c.id
              and sp.position = (select max(s.position) from assistant_shared_scopes s
                                 where s.conversation_id = c.id)) as "crossProjects"`

    const matchSource = postgres
        ? 'assistant_shared_search_messages m'
        : `assistant_shared_search_fts
           join assistant_shared_search_messages m on m.rowid = assistant_shared_search_fts.rowid`
    const matches = postgres
        ? "to_tsvector('simple', m.terms) @@ to_tsquery('simple', ?6)"
        : 'assistant_shared_search_fts match ?6'

    const searchStatement = sql.statement<
        HitRow,
        [string, string, string, string, string, string, number]
    >(
        `with eligible as (
            select c.id, c.title, c.last_activity_at
            from assistant_shared_conversations c
            where ${audience('?3', '?4')}
        ), hits as (
            select m.conversation_id, max(m.sequence) as sequence
            from ${matchSource}
            where ${matches}
            group by m.conversation_id
        )
        select c.id, c.title, ${scopeColumns},
            hit.message_id as "messageId", hit.position, hit.body as text
        from eligible c
        left join assistant_shared_participants vp
            on vp.conversation_id = c.id and vp.user_id = ?1
        left join hits h on h.conversation_id = c.id
        left join assistant_shared_search_messages hit
            on hit.conversation_id = c.id and hit.sequence = h.sequence
        where lower(c.title) like lower(?5) escape '!' or h.sequence is not null
        order by case when lower(c.title) like lower(?5) escape '!' then 0 else 1 end,
            coalesce(vp.pinned, 0) desc, c.last_activity_at desc, c.id
        limit ?7`
    )

    const titleOnlyStatement = sql.statement<
        HitRow,
        [string, string, string, string, string, number]
    >(
        `select c.id, c.title, ${scopeColumns},
            null as "messageId", null as position, null as text
        from assistant_shared_conversations c
        left join assistant_shared_participants vp
            on vp.conversation_id = c.id and vp.user_id = ?1
        where ${audience('?3', '?4')}
          and lower(c.title) like lower(?5) escape '!'
        order by coalesce(vp.pinned, 0) desc, c.last_activity_at desc, c.id
        limit ?6`
    )

    const writeStatement = sql.statement<
        never,
        [string, number, string, number, string, string, string]
    >(
        `insert into assistant_shared_search_messages
            (conversation_id, position, role, sequence, message_id, body, terms)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         on conflict (conversation_id, position, role) do nothing`
    )

    const discardStatement = sql.statement<never, [string, number]>(
        'delete from assistant_shared_search_messages where conversation_id = ?1 and position = ?2'
    )

    function scopeOf(row: HitRow): SharedSearchScope {
        if (row.scopeKind === 'private') return { kind: 'private' }
        if (row.scopeKind === 'channel' && row.projectId !== null && row.channelId !== null)
            return { kind: 'channel', projectId: row.projectId, channelId: row.channelId }
        if (row.scopeKind === 'cross_project')
            return {
                kind: 'cross_project',
                projectIds: (JSON.parse(row.crossProjects ?? '[]') as string[]).sort(),
            }
        return { kind: 'project', projectId: row.projectId ?? '' }
    }

    return {
        /**
         * Indexes one committed message. Partial answers never reach this call, and a message
         * carrying a recognizable credential is stored nowhere.
         */
        async index(message: SharedSearchMessage) {
            const searchable = searchableText(message.text)
            if (searchable === null) return false
            const sequence = message.position * 2 + (message.role === 'assistant' ? 1 : 0)
            const inserted = await writeStatement.run(
                message.conversationId,
                message.position,
                message.role,
                sequence,
                message.messageId,
                searchable.body,
                searchable.terms
            )
            return inserted.changes > 0
        },

        /** Drops the indexable text of one message. */
        discard: (conversationId: string, position: number) =>
            discardStatement.run(conversationId, position),

        /**
         * Ranks titles and committed messages inside the viewer's live scope. The accessible
         * projects are read here from the access model, never from the caller, so a route cannot
         * widen the set by passing a project list of its own.
         */
        async search(
            actor: SharedAssistantActor,
            query: string,
            filters: SharedSearchFilters = {}
        ) {
            if (query.trim() === '' || !sharedActorHasCapability(actor, 'conversation:read'))
                return []
            const memberships = await access.listProjectMembershipsForUser(actor.userId)
            const scoped = sharedViewerProjectIds(
                memberships.map(membership => membership.projectId),
                actor.key
            )
            const match = searchMatchQuery(query, postgres)
            const limit = Math.min(Math.max(filters.limit ?? defaultLimit, 1), maximumLimit)
            const parameters = [
                actor.userId,
                JSON.stringify(scoped),
                filters.projectId ?? '',
                filters.channelId ?? '',
                match.like,
            ] as const
            const rows = match.fts
                ? await searchStatement.all(...parameters, match.fts, limit)
                : await titleOnlyStatement.all(...parameters, limit)
            return rows.map(row => ({
                id: row.id,
                title: row.title,
                scope: scopeOf(row),
                messageId: row.messageId,
                position: row.position,
                snippet: row.text === null ? null : searchExcerpt(row.text, match.terms),
            })) satisfies SharedSearchHit[]
        },
    }
}

export type SharedAssistantSearchStore = ReturnType<typeof createSharedAssistantSearchStore>
