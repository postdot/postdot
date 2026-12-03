import {
    fetchQuoteData,
    QuoteTargetError,
    QuoteTargetForbiddenError,
    type QuoteFetcher,
} from '@postdot/core'

import { parseMastodonQuoteUrl } from './quote-url'

export { parseMastodonQuoteUrl, type MastodonQuoteUrl } from './quote-url'

/** Mastodon 4.5 advertises quote posts as API version 7. */
export const MASTODON_QUOTE_API_VERSION = 7

/** Whether the server accepts `quoted_status_id` and `quote_approval_policy`. */
export async function mastodonSupportsQuotes(
    origin: string,
    fetcher: QuoteFetcher = fetch
): Promise<boolean> {
    let server: { api_versions?: { mastodon?: unknown } } | null
    try {
        server = (await fetchQuoteData(
            new URL('/api/v2/instance', origin),
            fetcher
        )) as typeof server
    } catch {
        throw new QuoteTargetError('Quote support could not be checked on this Mastodon server')
    }
    const version = server?.api_versions?.mastodon
    return typeof version === 'number' && version >= MASTODON_QUOTE_API_VERSION
}

export interface MastodonQuoteContext {
    /** Origin of the connected account's server. */
    readonly origin: string
    readonly accessToken: string
    /** The connected account, whose own posts can always be quoted. */
    readonly accountId?: string | null
    readonly fetcher?: QuoteFetcher
}

/**
 * Resolves a Mastodon post link into the local status ID `quoted_status_id` needs.
 * A link on the connected server carries that ID and is read as the account. A link on
 * another server is looked up through search, which only works when the connection may
 * search: otherwise the author is asked for the link as their own server shows it.
 */
export async function resolveMastodonQuote(
    value: unknown,
    context: MastodonQuoteContext
): Promise<string> {
    const target = parseMastodonQuoteUrl(value)
    const fetcher = context.fetcher ?? fetch
    const origin = new URL(context.origin).origin
    if (!(await mastodonSupportsQuotes(origin, fetcher)))
        throw new QuoteTargetError(
            'This Mastodon server needs version 4.5 or later to publish quotes'
        )
    let status: MastodonQuotedStatus | null | undefined
    if (target.url.origin === origin) {
        try {
            // Read as the connected account: its own followers-only posts are quotable, and
            // `quote_approval.current_user` then answers for this account.
            status = (await fetchQuoteData(
                new URL(`/api/v1/statuses/${target.id}`, origin),
                fetcher,
                { accessToken: context.accessToken }
            )) as MastodonQuotedStatus | null
        } catch (error) {
            // A refused read is not proof the quote is refused; Mastodon decides at publication.
            if (error instanceof QuoteTargetForbiddenError) return target.id
            throw error
        }
        if (status?.id !== target.id)
            throw new QuoteTargetError('The Mastodon post could not be found')
    } else {
        const lookup = new URL('/api/v2/search', origin)
        lookup.search = new URLSearchParams({
            q: target.url.href,
            type: 'statuses',
            resolve: 'true',
            limit: '1',
        }).toString()
        let result: { statuses?: readonly MastodonQuotedStatus[] } | null
        try {
            result = (await fetchQuoteData(lookup, fetcher, {
                accessToken: context.accessToken,
            })) as typeof result
        } catch (error) {
            if (error instanceof QuoteTargetForbiddenError)
                throw new QuoteTargetError(
                    'Open the post on your own Mastodon server and use the link it shows there'
                )
            throw error
        }
        status = result?.statuses?.find(
            item => item.url === target.url.href || item.uri === target.url.href
        )
        if (!status || typeof status.id !== 'string' || !/^\d+$/.test(status.id))
            throw new QuoteTargetError('The Mastodon post could not be found')
    }
    assertQuotable(status, context.accountId ?? null)
    return status.id!
}

function assertQuotable(status: MastodonQuotedStatus, accountId: string | null) {
    const refused = new QuoteTargetError('The author of this Mastodon post does not allow quotes')
    if (status.visibility === 'direct') throw refused
    const approval = status.quote_approval
    if (!approval || (accountId !== null && status.account?.id === accountId)) return
    if (approval.current_user === 'denied') throw refused
    if (approval.current_user === 'automatic' || approval.current_user === 'manual') return
    const policies = [...(approval.automatic ?? []), ...(approval.manual ?? [])]
    if (policies.length === 0) throw refused
}

interface MastodonQuotedStatus {
    readonly id?: string
    readonly uri?: string
    readonly url?: string | null
    readonly visibility?: string
    readonly account?: { readonly id?: string }
    readonly quote_approval?: {
        readonly automatic?: readonly string[]
        readonly manual?: readonly string[]
        readonly current_user?: string
    }
}
