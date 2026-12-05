import { deleteInstagramMedia, instagramFacebookGraphOrigin } from '@postdot/instagram'

import { createRecordedItemRemoval } from '../recorded-item-removal'

export const instagramRemoval = createRecordedItemRemoval({
    id: 'instagram',
    checkEligibility: target =>
        target.scopes.includes('instagram_basic')
            ? null
            : {
                  code: 'unsupported',
                  errorMessage:
                      'Instagram only allows post deletion for Facebook Login connections',
              },
    parseItem: (target, mediaId) =>
        target.destinationType === 'account' &&
        target.destinationId === target.externalAccountId &&
        /^\d+$/.test(mediaId)
            ? mediaId
            : null,
    async prepareToken(target, context) {
        const secrets = await context.publisher.credentialStore.resolvePublisherCredentialSecrets(
            target.projectId,
            target.credentialId
        )
        // The Unified Login session pins the host of the exact token being sent.
        if (!secrets?.providerSession) return null
        try {
            const session = JSON.parse(secrets.providerSession) as {
                readonly graphOrigin?: unknown
            } | null
            return session?.graphOrigin === instagramFacebookGraphOrigin
                ? secrets.accessToken
                : null
        } catch {
            return null
        }
    },
    removeItem: (mediaId, input) =>
        deleteInstagramMedia({ ...input, mediaId, graphOrigin: instagramFacebookGraphOrigin }),
})
