import type { PublisherConnectionPolicy } from '@postdot/db'
import { normalizeWordPressSiteUrl } from '@postdot/wordpress'

export const wordpressPublisherConnectionPolicy: PublisherConnectionPolicy = {
    endpointUrlRequired: true,
    normalizeEndpointUrl(endpointUrl) {
        try {
            return normalizeWordPressSiteUrl(endpointUrl)
        } catch {
            return null
        }
    },
    defaultDestination: credential => ({
        type: 'account',
        id: credential.externalAccountId,
        name: credential.externalAccountName,
    }),
    validateDestination: destination =>
        destination.type === 'account' &&
        destination.id.trim().length > 0 &&
        !/\s/.test(destination.id) &&
        (destination.name === null || destination.name.trim().length > 0),
}
