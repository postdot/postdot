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

type Quote = { readonly label: string; readonly text: string }

/**
 * Keeps the quotes of a text that is about to be rewritten, then rewrites the text as it is once
 * they are saved, never as it was read before the request, so nothing typed meanwhile is lost
 * (GH #158). `quotes` and `rewrite` must read the latest state. Quotes typed while the first ones
 * were saved are kept in another round. When the text has nothing left to rewrite, the quotes kept
 * for it are removed again and the result is null. A failed save removes them too, then throws.
 */
export async function keepQuotesThenRewrite<Undo>(steps: {
    /** The quotes the text has now, or null when it has nothing to rewrite any more. */
    readonly quotes: () => readonly Quote[] | null
    readonly keep: (quotes: readonly Quote[]) => Promise<string[]>
    readonly forget: (ids: readonly string[]) => void
    readonly rewrite: () => Undo
}): Promise<{ readonly kept: readonly string[]; readonly undo: Undo } | null> {
    const kept: string[] = []
    const saved = new Set<string>()
    for (;;) {
        const current = steps.quotes()
        if (current === null) {
            if (kept.length > 0) steps.forget(kept)
            return null
        }
        const missing = current.filter(quote => !saved.has(quote.text))
        // Read and rewrite in the same turn: nothing can be typed in between.
        if (missing.length === 0) return { kept, undo: steps.rewrite() }
        try {
            kept.push(...(await steps.keep(missing)))
        } catch (error) {
            if (kept.length > 0) steps.forget(kept)
            throw error
        }
        for (const quote of missing) saved.add(quote.text)
    }
}
