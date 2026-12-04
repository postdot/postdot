import type { DatabaseHandle } from './client'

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
export function createPostPendingQuoteStore({ sql }: DatabaseHandle) {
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
            quote: PostPendingQuote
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
                return quote
            }, 'immediate')
        },
        async remove(projectId: string, postId: string, id: string): Promise<boolean> {
            return (await remove.all(projectId, postId, id)).length > 0
        },
    }
}

export type PostPendingQuoteStore = ReturnType<typeof createPostPendingQuoteStore>
