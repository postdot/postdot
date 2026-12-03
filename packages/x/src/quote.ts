import { parseQuoteUrl, QuoteTargetError } from '@postdot/core'

/** Reads the post ID from an x.com or twitter.com post link. */
export function xQuoteId(value: unknown): string {
    const url = parseQuoteUrl(value)
    const match =
        url && /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(url.hostname)
            ? /^\/(?:[A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status(?:es)?\/([0-9]{1,19})(?:\/(?:photo|video)\/\d)?\/?$/.exec(
                  url.pathname
              )
            : null
    if (!match) throw new QuoteTargetError('Enter the link of an X post from x.com')
    return match[1]!
}

/**
 * Resolves a quote target without reading it: X reads are billed per request and quoting
 * depends on the API plan, so X itself answers at publication with `quote_tweet_id`.
 */
export async function resolveXQuote(value: unknown): Promise<string> {
    return xQuoteId(value)
}

/** Why a quote is refused while the X application has quote posts turned off. */
export const X_QUOTE_POSTS_OFF_MESSAGE =
    'X quote posts are off. X includes quotes only in some API plans, so an administrator turns them on in the X application settings when the plan allows it.'

export const X_QUOTE_PLAN_REFUSED_MESSAGE =
    'X denied this application access to quote posts. Check that the application has an X API plan that includes quote posts.'

export const X_QUOTE_TARGET_REFUSED_MESSAGE =
    'X refused the quote for this post. If X restricts which posts your account can quote, choose a post that mentions the account or that the account wrote.'

/** The author-facing reason when X refuses a quote. */
export const X_QUOTE_REFUSED_MESSAGE =
    'X refused the quote. X allows quoting through its API only on some API plans, and the author may limit who can quote the post.'
