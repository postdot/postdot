import { QuoteTargetError, type QuoteFetcher } from '@postdot/core'

type Content = Readonly<Record<string, unknown>>

export interface QuoteResolutionContext {
    readonly accessToken: string
    readonly endpointUrl: string | null
    /** The connected account, whose own posts a platform may always let it quote. */
    readonly externalAccountId?: string | null
    readonly fetcher?: QuoteFetcher
}

/**
 * A provider's native quote capability. `check` refuses content the platform cannot combine
 * with a quote, `resolve` turns the pasted link into the platform's reference (or refuses it),
 * and `available` reports whether the connected server accepts quotes at all.
 */
export interface ProviderQuotePolicy {
    readonly check: (content: Content, hasMedia: boolean) => void
    readonly resolve: (value: unknown, context: QuoteResolutionContext) => Promise<unknown>
    readonly available?: (context: QuoteResolutionContext) => Promise<boolean>
}

export function checkQuoteCombination(incompatible: boolean, message: string): void {
    if (incompatible) throw new QuoteTargetError(message)
}
