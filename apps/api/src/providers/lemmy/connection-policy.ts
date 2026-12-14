import type { PublisherConnectionPolicy } from '@postdot/db'
import { normalizeLemmyCommunityId, normalizeLemmySiteUrl } from '@postdot/lemmy'

export const lemmyPublisherConnectionPolicy: PublisherConnectionPolicy = {
    endpointUrlRequired: true,
    normalizeEndpointUrl(endpointUrl) {
        try {
            return normalizeLemmySiteUrl(endpointUrl)
        } catch {
            return null
        }
    },
    defaultDestination: credential => ({
        type: 'account',
        id: credential.externalAccountId,
        name: credential.externalAccountName,
    }),
    validateDestination: destination => {
        if (destination.type !== 'channel') return false
        try {
            normalizeLemmyCommunityId(destination.id)
        } catch {
            return false
        }
        return destination.name === null || destination.name.trim().length > 0
    },
}
