import type { QueryClient, QueryKey } from '@tanstack/react-query'

interface PendingQuoteList {
    readonly pendingQuotes: readonly { readonly id: string }[]
}

/** The pending-quote calls a split needs, passed in so the steps stay testable. */
export interface PendingQuoteApi {
    listPostPendingQuotes(projectId: string, postId: string): Promise<PendingQuoteList>
    addPostPendingQuote(
        projectId: string,
        postId: string,
        quote: { readonly label: string; readonly text: string }
    ): Promise<PendingQuoteList>
    removePostPendingQuote(projectId: string, postId: string, id: string): Promise<unknown>
}

/**
 * Keeps quotes on the post before a split takes them out of the text. Returns the IDs this call
 * added, so an undo removes those and leaves quotes that were already waiting. When one quote
 * cannot be kept, the ones this call added are removed again before it throws, so a failed split
 * leaves the post as it was.
 */
export async function keepQuotes(
    api: PendingQuoteApi,
    client: QueryClient,
    key: QueryKey,
    projectId: string,
    postId: string,
    quotes: readonly { readonly label: string; readonly text: string }[]
): Promise<string[]> {
    const known = new Set(
        (await api.listPostPendingQuotes(projectId, postId)).pendingQuotes.map(quote => quote.id)
    )
    const added: string[] = []
    try {
        for (const quote of quotes) {
            const result = await api.addPostPendingQuote(projectId, postId, quote)
            client.setQueryData(key, result)
            for (const item of result.pendingQuotes)
                if (!known.has(item.id)) {
                    known.add(item.id)
                    added.push(item.id)
                }
        }
    } catch (error) {
        await Promise.allSettled(added.map(id => api.removePostPendingQuote(projectId, postId, id)))
        await client.invalidateQueries({ queryKey: key })
        throw error
    }
    return added
}
