import {
    X_QUOTE_EXECUTION_CONTRACT_REVISION,
    resolveXQuote,
    xQuoteChannelProfile,
} from '@postdot/x'

import { checkQuoteCombination, type ProviderQuotePolicy } from '../quote-contract'

export const quoteRevision = X_QUOTE_EXECUTION_CONTRACT_REVISION
export const quoteProfile = xQuoteChannelProfile
/** X accepts images beside `quote_tweet_id` but not a poll. */
export const quotePolicy = {
    check: (content, _hasMedia) =>
        checkQuoteCombination(content.poll !== undefined, 'An X quote cannot include a poll'),
    resolve: (url, _context) => resolveXQuote(url),
} satisfies ProviderQuotePolicy
