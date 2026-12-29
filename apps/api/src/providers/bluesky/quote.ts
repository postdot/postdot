import { BLUESKY_QUOTE_REVISIONS, resolveBlueskyQuote } from '@postdot/bluesky'

import { checkQuoteCombination, type ProviderQuotePolicy } from '../quote-contract'

/** Bluesky reads the quoted post from its public AppView; no account token is involved. */
export const quotePolicy = {
    revisions: BLUESKY_QUOTE_REVISIONS,
    check: (content, _hasMedia) =>
        checkQuoteCombination(
            content.external !== undefined,
            'A Bluesky quote cannot include a link card. Remove the link card or the quote.'
        ),
    resolve: (url, context) => resolveBlueskyQuote(url, context.fetcher),
} satisfies ProviderQuotePolicy
