import {
    LINKEDIN_QUOTE_EXECUTION_CONTRACT_REVISION,
    linkedinQuoteChannelProfile,
    resolveLinkedInQuote,
} from '@postdot/linkedin'

import { checkQuoteCombination, type ProviderQuotePolicy } from '../quote-contract'

export const quoteRevision = LINKEDIN_QUOTE_EXECUTION_CONTRACT_REVISION
export const quoteProfile = linkedinQuoteChannelProfile
/** A LinkedIn reshare carries commentary only, never its own media. */
export const quotePolicy = {
    check: (_content, hasMedia) =>
        checkQuoteCombination(hasMedia, 'A LinkedIn repost cannot include attachments'),
    resolve: (url, context) =>
        resolveLinkedInQuote(url, { accessToken: context.accessToken, fetcher: context.fetcher }),
} satisfies ProviderQuotePolicy
