import type { PublisherConnectionPolicy } from '@postdot/db'
import { normalizeDiscourseSiteUrl } from '@postdot/discourse'

export const discoursePublisherConnectionPolicy: PublisherConnectionPolicy = {
    endpointUrlRequired: true,
    normalizeEndpointUrl(endpointUrl) {
        try {
            return normalizeDiscourseSiteUrl(endpointUrl)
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
        (destination.type === 'account' || destination.type === 'channel') &&
        destination.id.trim().length > 0 &&
        !/\s/.test(destination.id) &&
        (destination.name === null || destination.name.trim().length > 0),
}
