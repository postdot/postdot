import { IconButton } from '@postdot/ui/components/icon-button'
import { toast } from '@postdot/ui/components/toast'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { CopyableText } from '@/components/preview-copy'
import { api } from '@/lib/api'
import { projectQueryKeys } from '@/lib/project-realtime'
import * as m from '@/paraglide/messages.js'

export type PostPendingQuote = Awaited<
    ReturnType<typeof api.listPostPendingQuotes>
>['pendingQuotes'][number]

/** A published channel of the post whose link a quote can point to. */
export interface PublishedPostLink {
    readonly channel: string
    readonly url: string
}

/**
 * Keeps quotes on the post before a split takes them out of the text. Returns the IDs this call
 * added, so an undo removes those and leaves quotes that were already waiting.
 */
export async function keepPendingQuotes(
    client: QueryClient,
    projectId: string,
    postId: string,
    quotes: readonly { readonly label: string; readonly text: string }[]
): Promise<string[]> {
    const key = projectQueryKeys.postPendingQuotes(projectId, postId)
    const known = new Set(
        (await api.listPostPendingQuotes(projectId, postId)).pendingQuotes.map(quote => quote.id)
    )
    const added: string[] = []
    for (const quote of quotes) {
        const result = await api.addPostPendingQuote(projectId, postId, quote)
        client.setQueryData(key, result)
        for (const item of result.pendingQuotes)
            if (!known.has(item.id)) {
                known.add(item.id)
                added.push(item.id)
            }
    }
    return added
}

/** Removes quotes a split added, when the split is undone. */
export function forgetPendingQuotes(
    client: QueryClient,
    projectId: string,
    postId: string,
    ids: readonly string[]
) {
    const key = projectQueryKeys.postPendingQuotes(projectId, postId)
    void Promise.all(ids.map(id => api.removePostPendingQuote(projectId, postId, id)))
        .then(results => {
            const last = results.at(-1)
            if (last) client.setQueryData(key, last)
        })
        .catch(() => client.invalidateQueries({ queryKey: key }))
}

/**
 * Text a split kept out of the post because another account posts it, quoting this one. It waits
 * here, never published by Postdot, until the person removes it. Nothing renders without one.
 */
export function PostPendingQuotes({
    projectId,
    postId,
    links,
    readOnly,
}: {
    readonly projectId: string
    readonly postId: string
    readonly links: readonly PublishedPostLink[]
    readonly readOnly: boolean
}) {
    const client = useQueryClient()
    const key = projectQueryKeys.postPendingQuotes(projectId, postId)
    const quotes = useQuery({
        queryKey: key,
        queryFn: () => api.listPostPendingQuotes(projectId, postId),
        refetchOnWindowFocus: false,
        retry: false,
    })
    const items = quotes.data?.pendingQuotes ?? []
    if (items.length === 0) return null

    async function remove(quote: PostPendingQuote) {
        try {
            client.setQueryData(key, await api.removePostPendingQuote(projectId, postId, quote.id))
        } catch {
            toast.add({ title: m.pending_quote_remove_failed(), type: 'error' })
            return
        }
        toast.add({
            title: m.pending_quote_removed(),
            type: 'success',
            timeout: 10_000,
            actionProps: {
                children: m.common_undo(),
                onClick: () =>
                    void api
                        .addPostPendingQuote(projectId, postId, {
                            label: quote.label,
                            text: quote.text,
                        })
                        .then(result => client.setQueryData(key, result))
                        .catch(() => client.invalidateQueries({ queryKey: key })),
            },
        })
    }

    return (
        <section
            data-post-pending-quotes
            aria-labelledby="post-pending-quotes-title"
            className="mt-5 space-y-4">
            <div className="space-y-1">
                <h2 id="post-pending-quotes-title" className="text-sm font-medium">
                    {m.pending_quote_title({ count: items.length })}
                </h2>
                <p className="text-xs text-muted-foreground">
                    {links.length > 0 ? m.pending_quote_ready() : m.pending_quote_waiting()}
                </p>
            </div>
            {items.map(quote => (
                <article
                    key={quote.id}
                    data-post-pending-quote={quote.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1">
                    <div className="min-w-0 space-y-1">
                        {quote.label ? (
                            <p className="text-xs text-muted-foreground">{quote.label}</p>
                        ) : null}
                        <CopyableText
                            action="copy-pending-quote"
                            label={m.pending_quote_copy()}
                            text={quote.text}>
                            <p className="whitespace-pre-wrap break-words text-sm leading-6">
                                {quote.text}
                            </p>
                        </CopyableText>
                        {links.map(link => (
                            <CopyableText
                                key={link.url}
                                action="copy-pending-quote-link"
                                label={m.pending_quote_copy_link({ channel: link.channel })}
                                text={link.url}>
                                <p className="truncate text-xs text-muted-foreground">
                                    <span>{link.channel}</span>{' '}
                                    <a
                                        className="text-link"
                                        href={link.url}
                                        target="_blank"
                                        rel="noreferrer">
                                        {link.url}
                                    </a>
                                </p>
                            </CopyableText>
                        ))}
                    </div>
                    {readOnly ? null : (
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            label={m.pending_quote_remove()}
                            data-post-pending-quote-remove
                            onClick={() => void remove(quote)}>
                            <CloseIcon aria-hidden="true" />
                        </IconButton>
                    )}
                </article>
            ))}
        </section>
    )
}
