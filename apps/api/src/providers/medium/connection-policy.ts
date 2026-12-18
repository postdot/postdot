import type { PublisherConnectionPolicy } from '@postdot/db'
import { isMediumId } from '@postdot/medium'

export const mediumPublisherConnectionPolicy: PublisherConnectionPolicy = {
    defaultDestination: credential => ({
        type: 'account',
        id: credential.externalAccountId,
        name: credential.externalAccountName,
    }),
    validateDestination: destination =>
        (destination.type === 'account' || destination.type === 'organization') &&
        isMediumId(destination.id.trim()) &&
        (destination.name === null || destination.name.trim().length > 0),
}
