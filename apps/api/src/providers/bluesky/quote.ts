import {
    BLUESKY_QUOTE_EXECUTION_CONTRACT_REVISION,
    blueskyQuoteChannelProfile,
    resolveBlueskyQuote,
} from '@postdot/bluesky'

import { checkQuoteCombination, type ProviderQuotePolicy } from '../quote-contract'

export const quoteRevision = BLUESKY_QUOTE_EXECUTION_CONTRACT_REVISION
export const quoteProfile = blueskyQuoteChannelProfile
/** Bluesky reads the quoted post from its public AppView; no account token is involved. */
export const quotePolicy = {
    check: (content, _hasMedia) =>
        checkQuoteCombination(
            content.external !== undefined,
            'A Bluesky quote cannot include a link card. Remove the link card or the quote.'
        ),
    resolve: (url, context) => resolveBlueskyQuote(url, context.fetcher),
} satisfies ProviderQuotePolicy
