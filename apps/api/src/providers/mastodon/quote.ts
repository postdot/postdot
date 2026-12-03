import { QuoteTargetError } from '@postdot/core'
import {
    MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION,
    mastodonQuoteChannelProfile,
    mastodonSupportsQuotes,
    resolveMastodonQuote,
} from '@postdot/mastodon'

import { checkQuoteCombination, type ProviderQuotePolicy } from '../quote-contract'

export const quoteRevision = MASTODON_QUOTE_EXECUTION_CONTRACT_REVISION
export const quoteProfile = mastodonQuoteChannelProfile
/**
 * Mastodon 4.5 quotes carry text only: attachments and polls are refused beside a quote, and
 * Mastodon refuses a quote sent as a private mention (`direct` visibility).
 */
export const quotePolicy = {
    check: (content, hasMedia) => {
        checkQuoteCombination(
            hasMedia || content.poll !== undefined,
            'A Mastodon quote cannot include attachments or a poll'
        )
        checkQuoteCombination(
            content.visibility === 'direct',
            'A Mastodon quote cannot be a private mention. Choose another visibility.'
        )
    },
    resolve: (url, context) =>
        resolveMastodonQuote(url, {
            origin: requireOrigin(context.endpointUrl),
            accessToken: context.accessToken,
            accountId: context.externalAccountId,
            fetcher: context.fetcher,
        }),
    available: context =>
        mastodonSupportsQuotes(requireOrigin(context.endpointUrl), context.fetcher),
} satisfies ProviderQuotePolicy

function requireOrigin(origin: string | null): string {
    if (!origin) throw new QuoteTargetError('Connect a Mastodon account to quote a post')
    return origin
}
