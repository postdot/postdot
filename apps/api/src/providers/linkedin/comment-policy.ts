import { DomainInvariantError, requireNonBlank, type ProviderCommentPolicy } from '@postdot/core'
import {
    isLinkedInPostUrn,
    linkedInCommentTextLimit,
    linkedInCommentTextValid,
} from '@postdot/linkedin'

export const linkedInCommentPolicy = {
    id: 'linkedin',
    textLimit: linkedInCommentTextLimit,
    maxTextLength: linkedInCommentTextLimit,
    requiresInstanceOrigin: false,
    normalizeText(value) {
        const text = requireNonBlank(value, 'comment text')
        if (!linkedInCommentTextValid(text))
            throw new DomainInvariantError(
                'invalid_input',
                'The LinkedIn comment exceeds the text limit'
            )
        return text
    },
    resolveParent({ externalId, receiptExternalId }) {
        const id = receiptExternalId ?? externalId
        return id && isLinkedInPostUrn(id)
            ? { rootUri: id, accountId: null, instanceOrigin: null }
            : null
    },
    identityFailure() {
        // The reply adapter checks authorization against the exact destination before dispatch.
        return null
    },
    publicationId: rootUri => rootUri,
} satisfies ProviderCommentPolicy<'linkedin'>
