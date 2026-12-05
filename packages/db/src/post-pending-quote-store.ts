import type { DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'

export interface PostPendingQuote {
    readonly id: string
    /** The marker's own words, such as "Quote-tweet from the founder's account". */
    readonly label: string
    readonly text: string
    readonly createdAt: number
}

/** A post keeps a few quotes at most; a split adds one per quote section. */
export const MAX_POST_PENDING_QUOTES = 20

/**
 * Quotes a split took out of a post. They wait on the post until the person posts them from the
 * other account, then removes them. Cascades with the post.
 */
export function createPostPendingQuoteStore(database: DatabaseHandle) {
    const { sql } = database
    const journal = createEventJournalStore(database)
    const list = sql.statement<PostPendingQuote, [string, string]>(
        `select id, label, text, created_at as "createdAt" from post_pending_quotes
         where project_id = ?1 and post_id = ?2 order by created_at, id`
    )
    const count = sql.statement<{ n: number }, [string, string]>(
        'select count(*) as n from post_pending_quotes where project_id = ?1 and post_id = ?2'
    )
    const insert = sql.statement<void, [string, string, string, string, string, number]>(
        `insert into post_pending_quotes (project_id, post_id, id, label, text, created_at)
         values (?1, ?2, ?3, ?4, ?5, ?6)`
    )
    const remove = sql.statement<{ id: string }, [string, string, string]>(
        `delete from post_pending_quotes where project_id = ?1 and post_id = ?2 and id = ?3
         returning id`
    )

    const actor = sql.statement<{ id: string }, [string, string]>(
        `select id from actors where project_id = ?1
         and (subject_id = ?2 and kind in ('human', 'agent', 'api_token') or kind = 'system')
         order by case when kind = 'system' then 1 else 0 end, created_at, id limit 1`
    )

    /**
     * Tells open views of the post that its quotes changed, in the same transaction, so the live
     * project stream carries it (`post.pending_quotes.updated`). Without an actor in the project
     * there is no fact to record, and other views see the change on their next read.
     */
    async function announce(projectId: string, postId: string, subjectId: string, at: number) {
        const row = await actor.get(projectId, subjectId)
        if (!row) return
        await journal.append({
            projectId,
            actorId: row.id,
            name: 'post.pending_quotes.updated',
            version: 1,
            subject: { type: 'post', id: postId },
            payload: {},
            occurredAt: at,
        })
    }

    async function read(projectId: string, postId: string): Promise<PostPendingQuote[]> {
        return (await list.all(projectId, postId)).map(row => ({
            ...row,
            createdAt: Number(row.createdAt),
        }))
    }

    return {
        list: read,
        /**
         * Adds a quote unless the post already waits on the same text. Returns null when the
         * post is at its limit.
         */
        async add(
            projectId: string,
            postId: string,
            quote: PostPendingQuote,
            subjectId: string
        ): Promise<PostPendingQuote | null> {
            return sql.transaction(async () => {
                const existing = (await read(projectId, postId)).find(
                    item => item.text === quote.text
                )
                if (existing) return existing
                const current = Number((await count.get(projectId, postId))?.n ?? 0)
                if (current >= MAX_POST_PENDING_QUOTES) return null
                await insert.run(
                    projectId,
                    postId,
                    quote.id,
                    quote.label,
                    quote.text,
                    quote.createdAt
                )
                await announce(projectId, postId, subjectId, quote.createdAt)
                return quote
            }, 'immediate')
        },
        async remove(
            projectId: string,
            postId: string,
            id: string,
            subjectId: string,
            at: number
        ): Promise<boolean> {
            return sql.transaction(async () => {
                if ((await remove.all(projectId, postId, id)).length === 0) return false
                await announce(projectId, postId, subjectId, at)
                return true
            }, 'immediate')
        },
    }
}

export type PostPendingQuoteStore = ReturnType<typeof createPostPendingQuoteStore>
