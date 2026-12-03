import { DomainInvariantError, requireNonBlank, type ProviderCommentPolicy } from '@postdot/core'
import {
    hasInstagramCommentPermission,
    INSTAGRAM_COMMENT_TEXT_LIMIT,
    isInstagramMediaId,
} from '@postdot/instagram'

export const instagramCommentPolicy = {
    id: 'instagram',
    textLimit: INSTAGRAM_COMMENT_TEXT_LIMIT,
    maxTextLength: INSTAGRAM_COMMENT_TEXT_LIMIT,
    requiresInstanceOrigin: false,
    normalizeText(value) {
        const text = requireNonBlank(value, 'first comment text')
        if (text.length > INSTAGRAM_COMMENT_TEXT_LIMIT) {
            throw new DomainInvariantError(
                'invalid_input',
                `first comment text must not exceed ${INSTAGRAM_COMMENT_TEXT_LIMIT} UTF-16 code units`
            )
        }
        return text
    },
    resolveParent({ externalId, receiptExternalId }) {
        const id = receiptExternalId ?? externalId
        if (!id || !isInstagramMediaId(id)) return null
        return {
            rootUri: id,
            instanceOrigin: null,
            accountId: null,
        }
    },
    identityFailure(_parent, identity) {
        let scopes: unknown
        try {
            scopes = JSON.parse(identity.scopes)
        } catch {
            return 'authorization'
        }
        return Array.isArray(scopes) &&
            scopes.every((scope): scope is string => typeof scope === 'string') &&
            hasInstagramCommentPermission(scopes)
            ? null
            : 'authorization'
    },
    publicationId: rootUri => rootUri,
} as const satisfies ProviderCommentPolicy<'instagram'>
