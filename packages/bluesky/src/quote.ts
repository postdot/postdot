import { ComAtprotoRepoStrongRef } from '@atproto/api'
import { fetchQuoteData, QuoteTargetError, type QuoteFetcher } from '@postdot/core'

import { parseBlueskyQuoteUrl } from './quote-url'

export { parseBlueskyQuoteUrl } from './quote-url'

export const BLUESKY_PUBLIC_APPVIEW_URL = 'https://public.api.bsky.app'

export interface BlueskyQuoteReference {
    readonly uri: string
    readonly cid: string
}

/**
 * Resolves a bsky.app post link into the strong reference `app.bsky.embed.record` needs.
 * Reads only the public AppView: the post itself, then its postgate, which is where an
 * author disables quotes (`app.bsky.feed.postgate#disableRule`).
 */
export async function resolveBlueskyQuote(
    value: unknown,
    fetcher: QuoteFetcher = fetch,
    appViewUrl = BLUESKY_PUBLIC_APPVIEW_URL
): Promise<BlueskyQuoteReference> {
    const { actor, key } = parseBlueskyQuoteUrl(value)
    const endpoint = (method: string, query: Record<string, string>) => {
        const url = new URL(`/xrpc/${method}`, appViewUrl)
        url.search = new URLSearchParams(query).toString()
        return url
    }
    const did = actor.startsWith('did:')
        ? actor
        : (
              (await fetchQuoteData(
                  endpoint('com.atproto.identity.resolveHandle', { handle: actor }),
                  fetcher,
                  { absentStatuses: [400] }
              )) as { did?: unknown } | null
          )?.did
    if (typeof did !== 'string' || !/^did:[a-z0-9]+:[a-zA-Z0-9._:%-]+$/.test(did))
        throw new QuoteTargetError('The Bluesky account could not be found')
    const uri = `at://${did}/app.bsky.feed.post/${key}`
    const result = (await fetchQuoteData(
        endpoint('app.bsky.feed.getPosts', { uris: uri }),
        fetcher
    )) as BlueskyPostList | null
    const post = result?.posts?.find(candidate => candidate.uri === uri)
    const checked = ComAtprotoRepoStrongRef.validateMain({ uri, cid: post?.cid })
    if (!checked.success) throw new QuoteTargetError('The Bluesky post could not be found')
    if (post?.viewer?.embeddingDisabled === true)
        throw new QuoteTargetError('The author of this Bluesky post has disabled quotes')
    const gate = (await fetchQuoteData(
        endpoint('com.atproto.repo.getRecord', {
            repo: did,
            collection: 'app.bsky.feed.postgate',
            rkey: key,
        }),
        fetcher,
        { absentStatuses: [400, 404] }
    )) as BlueskyPostgateRecord | null
    if (
        gate?.value?.embeddingRules?.some(
            rule => rule?.$type === 'app.bsky.feed.postgate#disableRule'
        )
    )
        throw new QuoteTargetError('The author of this Bluesky post has disabled quotes')
    return { uri: checked.value.uri, cid: checked.value.cid }
}

/** Maps a PDS refusal of a quoted record to the author-facing reason. */
export function isBlueskyQuoteRefusal(error: unknown): boolean {
    return (
        error instanceof Error &&
        /quote|postgate|embedding ?disabled|embeddingRules|detached/i.test(error.message)
    )
}

type BlueskyPostList = {
    readonly posts?: readonly {
        readonly uri?: string
        readonly cid?: string
        readonly viewer?: { readonly embeddingDisabled?: boolean }
    }[]
}

type BlueskyPostgateRecord = {
    readonly value?: { readonly embeddingRules?: readonly ({ readonly $type?: string } | null)[] }
}
