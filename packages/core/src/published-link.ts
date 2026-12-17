/**
 * What a form records when a person types the link where a post or an action was published
 * (QA1A-22, GH #471).
 *
 * The link is stored and later drawn as a link, so the same rule decides it everywhere a
 * published link is accepted: Studio's fields and the endpoints behind them. A field that
 * cannot represent a value refuses it rather than storing something that reads as a link
 * and opens nothing.
 */
export type PublishedLinkDecision =
    | { readonly externalUrl: string | undefined; readonly kind: 'record' }
    | { readonly kind: 'refuse' }

export function publishedLinkDecision(typed: string | null | undefined): PublishedLinkDecision {
    const value = typed?.trim() ?? ''
    if (value.length === 0) return { externalUrl: undefined, kind: 'record' }
    try {
        const url = new URL(value)
        if (url.protocol === 'http:' || url.protocol === 'https:') {
            return { externalUrl: url.toString(), kind: 'record' }
        }
    } catch {
        // Not a web address at all: refused below.
    }
    return { kind: 'refuse' }
}
