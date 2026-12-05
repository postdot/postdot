import {
    X_QUOTE_EXECUTION_CONTRACT_REVISION,
    X_QUOTE_POSTS_OFF_MESSAGE,
    resolveXQuote,
    xQuoteChannelProfile,
} from '@postdot/x'

import { checkQuoteCombination, type ProviderQuotePolicy } from '../quote-contract'

export const quoteRevision = X_QUOTE_EXECUTION_CONTRACT_REVISION
export const quoteProfile = xQuoteChannelProfile
/**
 * X accepts images beside `quote_tweet_id` but not a poll. X removed quotes from its self-serve
 * API plans on 2026-04-20, so quotes need the X application's `quotePostsEnabled` setting.
 */
export const quotePolicy = {
    applicationOptIn: { refusal: X_QUOTE_POSTS_OFF_MESSAGE },
    check: (content, _hasMedia) =>
        checkQuoteCombination(content.poll !== undefined, 'An X quote cannot include a poll'),
    resolve: (url, _context) => resolveXQuote(url),
} satisfies ProviderQuotePolicy
