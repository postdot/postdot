import { DomainInvariantError, requireNonBlank, type ProviderCommentPolicy } from '@postdot/core'
import { isXPostTextValid, X_MAX_WEIGHTED_POST_LENGTH } from '@postdot/x'

export const xCommentPolicy = {
    id: 'x',
    textLimit: X_MAX_WEIGHTED_POST_LENGTH,
    maxTextLength: 10_000,
    requiresInstanceOrigin: false,
    normalizeText(value) {
        const text = requireNonBlank(value, 'first comment text')
        if (!isXPostTextValid(text))
            throw new DomainInvariantError(
                'invalid_input',
                'The X comment exceeds the weighted text limit'
            )
        return text
    },
    resolveParent({ externalId, receiptExternalId }) {
        const id = receiptExternalId ?? externalId
        return id && /^\d{1,19}$/.test(id)
            ? { rootUri: id, instanceOrigin: null, accountId: null }
            : null
    },
    identityFailure(_parent, identity) {
        try {
            const scopes: unknown = JSON.parse(identity.scopes)
            return Array.isArray(scopes) && scopes.includes('tweet.write') ? null : 'authorization'
        } catch {
            return 'authorization'
        }
    },
    publicationId: rootUri => rootUri,
} satisfies ProviderCommentPolicy<'x'>
