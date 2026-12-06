import { looksLikeAssistantMemoryCredential } from '@postdot/core'
// cspell:ignore recordset

import type { DatabaseHandle } from './client'

interface ConversationKey {
    readonly userId: string
    readonly id: string
}

interface SearchMessage {
    readonly id: number
    readonly text: string
    readonly timestamp: number
}

interface SearchRow {
    readonly id: string
    readonly title: string
    readonly messageId: string | null
    readonly text: string | null
}

const wordPattern = /[\p{L}\p{N}\p{M}]+/gu

// Credentials never come from settings or tool data. Exclude recognizable credentials
// pasted into a message, including credentials subsequently repeated by the model.
const labeledCredential = new RegExp(
    String.raw`\b(?:api[_ -]?key|password|access[_ -]?token|refresh[_ -]?token|` +
        String.raw`client[_ -]?secret)[\s"']{0,8}[:=]\s*["']?[^\s"']+`,
    'i'
)

function containsCredential(text: string): boolean {
    return (
        looksLikeAssistantMemoryCredential(text) ||
        labeledCredential.test(text) ||
        /\b(?:Bearer|Basic)\s+[\w.+/~=-]{8,}/i.test(text) ||
        /https?:\/\/[^\s/@:]+:[^\s/@]+@/i.test(text)
    )
}

function fold(text: string): string {
    return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ß', 'ss')
}

function searchTerms(text: string): string[] {
    return fold(text).match(wordPattern) ?? []
}

function excerpt(text: string, terms: readonly string[]): string {
    const last = terms.at(-1)
    let start = 0
    for (const word of text.matchAll(wordPattern)) {
        const folded = fold(word[0])
        if ((last !== undefined && folded.startsWith(last)) || terms.includes(folded)) {
            start = Math.max(0, word.index - 48)
            break
        }
    }
    const end = Math.min(text.length, start + 180)
    return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '')
}

export function createAssistantSearchStore({ sql }: DatabaseHandle) {
    const postgres = sql.dialect === 'postgres'
    const matchSource = postgres
        ? 'assistant_search_messages m'
        : `assistant_search_fts
           join assistant_search_messages m on m.rowid = assistant_search_fts.rowid`
    const matches = postgres
        ? "to_tsvector('simple', m.terms) @@ to_tsquery('simple', ?3)"
        : 'assistant_search_fts match ?3'
    // Keep one hit per conversation. For equal title rank, preserve the history order.
    const search = sql.statement<SearchRow, [string, string, string, number]>(
        `with hits as (
            select m.conversation_id, max(m.message_id) as message_id
            from ${matchSource}
            where m.user_id = ?1 and ${matches}
            group by m.conversation_id
        )
        select c.id, c.title, cast(h.message_id as text) as "messageId", m.body as text
        from assistant_conversations c
        left join hits h on h.conversation_id = c.id
        left join assistant_search_messages m
            on m.user_id = c.user_id and m.conversation_id = c.id and m.message_id = h.message_id
        where c.user_id = ?1
            and (lower(c.title) like lower(?2) escape '!' or h.message_id is not null)
        order by case when lower(c.title) like lower(?2) escape '!' then 0 else 1 end,
            c.pinned desc, c.updated_at desc, c.id
        limit ?4`
    )
    const titleOnly = sql.statement<SearchRow, [string, string, number]>(
        `select id, title, null as "messageId", null as text
        from assistant_conversations
        where user_id = ?1 and lower(title) like lower(?2) escape '!'
        order by pinned desc, updated_at desc, id limit ?3`
    )
    const page = sql.statement<ConversationKey, [string, string]>(
        `select user_id as "userId", id from assistant_conversations
        where (user_id, id) > (?1, ?2) order by user_id, id limit 32`
    )
    const progress = sql.statement<{ cursor: number }, [string, string]>(
        `select cursor_id as cursor from assistant_search_progress
         where user_id = ?1 and conversation_id = ?2`
    )
    const advance = sql.statement<never, [string, string, number]>(
        `insert into assistant_search_progress (user_id, conversation_id, cursor_id)
        select user_id, id, ?3 from assistant_conversations where user_id = ?1 and id = ?2
        on conflict (user_id, conversation_id) do update set cursor_id = excluded.cursor_id
        where assistant_search_progress.cursor_id < excluded.cursor_id`
    )
    const insertBatch = sql.statement<never, [string, string, string]>(
        `insert into assistant_search_messages (user_id, conversation_id, message_id, body, terms)
        ${
            postgres
                ? `select ?1, ?2, id, body, terms
                from jsonb_to_recordset(cast(cast(?3 as text) as jsonb))
                    as m(id bigint, body text, terms text)`
                : `select ?1, ?2, json_extract(value, '$.id'), json_extract(value, '$.body'),
                    json_extract(value, '$.terms') from json_each(?3) where true`
        }
        on conflict (user_id, conversation_id, message_id) do nothing`
    )

    const lockViewer = postgres
        ? sql.statement<never, [string | null]>(
              `select id from "user" where cast(?1 as text) is null or id = ?1
               order by id for no key update`
          )
        : undefined
    const erasedAt = sql.statement<{ erasedAt: number }, [string]>(
        'select erased_at as "erasedAt" from assistant_search_erasure where user_id = ?1'
    )
    const markErased = sql.statement<never, [string | null, number]>(
        `insert into assistant_search_erasure (user_id, erased_at)
        select id, ?2 from "user" where cast(?1 as text) is null or id = ?1
        on conflict (user_id) do update set erased_at = excluded.erased_at
        where assistant_search_erasure.erased_at < excluded.erased_at`
    )
    const clear = sql.statement<never, [string | null]>(
        'delete from assistant_search_messages where cast(?1 as text) is null or user_id = ?1'
    )

    const discard = sql.statement<never, [string, string]>(
        'delete from assistant_search_messages where user_id = ?1 and conversation_id = ?2'
    )

    return {
        page: (after?: ConversationKey) => page.all(after?.userId ?? '', after?.id ?? ''),
        cursor: async ({ userId, id }: ConversationKey) =>
            Number((await progress.get(userId, id))?.cursor ?? 0),
        async append({ userId, id }: ConversationKey, cursor: number, messages: SearchMessage[]) {
            const rows = messages.flatMap(({ id, text, timestamp }) => {
                if (containsCredential(text)) return []
                const terms = searchTerms(text).join(' ')
                const body = text.replaceAll('\0', ' ')
                return terms ? [{ id, body, terms, timestamp }] : []
            })
            await sql.transaction(async () => {
                await lockViewer?.all(userId)
                if ((await advance.run(userId, id, cursor)).changes === 0 || rows.length === 0)
                    return
                const cutoff = Number((await erasedAt.get(userId))?.erasedAt ?? 0)
                const eligible = rows.filter(row => row.timestamp > cutoff)
                if (eligible.length > 0) await insertBatch.run(userId, id, JSON.stringify(eligible))
            }, 'immediate')
        },
        discard: ({ userId, id }: ConversationKey) => discard.run(userId, id),
        async erase(userId: string | null, now: number) {
            await sql.transaction(async () => {
                await lockViewer?.all(userId)
                await markErased.run(userId, now)
                await clear.run(userId)
            }, 'immediate')
        },
        async search(userId: string, query: string, limit = 30) {
            const cleaned = query.trim()
            if (cleaned === '') return []
            const title = `%${cleaned.replace(/[!%_]/g, '!$&')}%`
            const terms = searchTerms(cleaned)
            const ftsQuery = terms
                .map((term, index) => {
                    const prefix = index === terms.length - 1
                    return postgres
                        ? `${term}${prefix ? ':*' : ''}`
                        : `"${term}"${prefix ? '*' : ''}`
                })
                .join(postgres ? ' & ' : ' AND ')
            const rows = ftsQuery
                ? await search.all(userId, title, ftsQuery, limit)
                : await titleOnly.all(userId, title, limit)
            return rows.flatMap(({ text, ...row }) => {
                const title = containsCredential(row.title) ? '' : row.title
                if (title === '' && row.title !== '' && text === null) return []
                return [{ ...row, title, snippet: text === null ? null : excerpt(text, terms) }]
            })
        },
    }
}

export type AssistantSearchStore = ReturnType<typeof createAssistantSearchStore>
