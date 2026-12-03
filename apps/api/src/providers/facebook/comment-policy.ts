import { DomainInvariantError, requireNonBlank, type ProviderCommentPolicy } from '@postdot/core'
import {
    FACEBOOK_COMMENT_TEXT_LIMIT,
    FACEBOOK_COMMENT_WRITE_PERMISSION,
    facebookPostPageId,
} from '@postdot/facebook'

export const facebookCommentPolicy = {
    id: 'facebook',
    textLimit: FACEBOOK_COMMENT_TEXT_LIMIT,
    maxTextLength: FACEBOOK_COMMENT_TEXT_LIMIT,
    requiresInstanceOrigin: false,
    normalizeText(value) {
        const text = requireNonBlank(value, 'first comment text')
        if (text.length > FACEBOOK_COMMENT_TEXT_LIMIT) {
            throw new DomainInvariantError(
                'invalid_input',
                `first comment text must not exceed ${FACEBOOK_COMMENT_TEXT_LIMIT} UTF-16 code units`
            )
        }
        return text
    },
    resolveParent({ externalId, receiptExternalId }) {
        const id = receiptExternalId ?? externalId
        if (!id) return null
        const pageId = facebookPostPageId(id)
        if (!pageId) return null
        return {
            rootUri: id,
            instanceOrigin: null,
            accountId: pageId,
        }
    },
    identityFailure(parent, identity) {
        if (parent.accountId && parent.accountId !== identity.accountId) return 'account'
        let scopes: unknown
        try {
            scopes = JSON.parse(identity.scopes)
        } catch {
            return 'authorization'
        }
        return Array.isArray(scopes) && scopes.includes(FACEBOOK_COMMENT_WRITE_PERMISSION)
            ? null
            : 'authorization'
    },
    publicationId: rootUri => rootUri,
} as const satisfies ProviderCommentPolicy<'facebook'>
