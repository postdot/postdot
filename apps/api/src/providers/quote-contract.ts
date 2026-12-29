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
    /** The execution revisions that quote, when more than the current one does. */
    readonly revisions?: readonly string[]
    readonly check: (content: Content, hasMedia: boolean) => void
    readonly resolve: (value: unknown, context: QuoteResolutionContext) => Promise<unknown>
    readonly available?: (context: QuoteResolutionContext) => Promise<boolean>
    /**
     * Present when the platform grants quotes only on some API plans: quotes stay off until an
     * operator turns them on in the provider application, and `refusal` says why otherwise.
     */
    readonly applicationOptIn?: { readonly refusal: string }
}

/** Whether the provider application that issued a credential has native quote posts on. */
export async function applicationQuotePostsEnabled(
    store: {
        getProviderApplicationConfiguration(
            id: string
        ): Promise<{ readonly state: string; readonly quotePostsEnabled: boolean } | null>
    },
    providerApplicationId: string | null | undefined
): Promise<boolean> {
    // Deployment (environment) applications have no stored row, so they cannot opt in.
    if (!providerApplicationId) return false
    const application = await store.getProviderApplicationConfiguration(providerApplicationId)
    return application?.state === 'active' && application.quotePostsEnabled
}

export function checkQuoteCombination(incompatible: boolean, message: string): void {
    if (incompatible) throw new QuoteTargetError(message)
}
