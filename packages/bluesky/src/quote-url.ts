import { parseQuoteUrl, QuoteTargetError } from '@postdot/core'

/** Reads `https://bsky.app/profile/<handle or DID>/post/<record key>`. */
export function parseBlueskyQuoteUrl(value: unknown): {
    readonly actor: string
    readonly key: string
} {
    const url = parseQuoteUrl(value)
    const match =
        url?.hostname === 'bsky.app'
            ? /^\/profile\/([a-zA-Z0-9.:_-]+)\/post\/([a-zA-Z0-9._~:-]{1,512})\/?$/.exec(
                  url.pathname
              )
            : null
    if (!match) throw new QuoteTargetError('Enter the link of a Bluesky post from bsky.app')
    return {
        actor: match[1]!.toLowerCase().startsWith('did:') ? match[1]! : match[1]!.toLowerCase(),
        key: match[2]!,
    }
}
