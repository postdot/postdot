import { parseQuoteUrl, QuoteTargetError } from '@postdot/core'

export interface MastodonQuoteUrl {
    readonly url: URL
    /** The status ID on the server that serves this link. */
    readonly id: string
}

/**
 * Reads a Mastodon status link: `/@name/<id>`, `/@name@remote.example/<id>` (a remote post
 * opened on the reader's own server) or the ActivityPub form `/users/<name>/statuses/<id>`.
 */
export function parseMastodonQuoteUrl(value: unknown): MastodonQuoteUrl {
    const url = parseQuoteUrl(value)
    const match = url
        ? /^\/(?:@[A-Za-z0-9_.-]+(?:@[A-Za-z0-9.-]+)?|users\/[A-Za-z0-9_.-]+\/statuses)\/(\d{1,20})\/?$/.exec(
              url.pathname
          )
        : null
    if (!url || !match) throw new QuoteTargetError('Enter the link of a Mastodon post')
    const clean = new URL(url.href)
    clean.search = ''
    clean.hash = ''
    return { url: clean, id: match[1]! }
}
