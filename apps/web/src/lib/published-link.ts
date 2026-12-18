import { publishedLinkDecision as decidePublishedLink } from '@postdot/core'

import * as m from '@/paraglide/messages.js'

/**
 * What a field records when a person types a published link, and the sentence it shows
 * beside the input when it cannot (QA1A-22, GH #471).
 *
 * The rule itself lives in `@postdot/core` so the API endpoints behind these fields answer
 * exactly as the field does; this module adds only the words the field displays.
 */
export type PublishedLinkDecision =
    | { readonly externalUrl: string | undefined; readonly kind: 'record' }
    | { readonly kind: 'refuse'; readonly sentence: string }

export function publishedLinkDecision(typed: string): PublishedLinkDecision {
    const decision = decidePublishedLink(typed)
    if (decision.kind === 'record') return decision
    return { kind: 'refuse', sentence: m.publication_outcome_external_url_invalid() }
}
