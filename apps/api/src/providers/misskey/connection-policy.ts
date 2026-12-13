import type { PublisherConnectionPolicy } from '@postdot/db'
import { normalizeMisskeySiteUrl } from '@postdot/misskey'

export const misskeyPublisherConnectionPolicy: PublisherConnectionPolicy = {
    endpointUrlRequired: true,
    normalizeEndpointUrl(endpointUrl) {
        try {
            return normalizeMisskeySiteUrl(endpointUrl)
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
