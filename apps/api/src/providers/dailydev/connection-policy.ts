import { isDailydevId } from '@postdot/dailydev'
import type { PublisherConnectionPolicy } from '@postdot/db'

export const dailydevPublisherConnectionPolicy: PublisherConnectionPolicy = {
    defaultDestination: credential => ({
        type: 'account',
        id: credential.externalAccountId,
        name: credential.externalAccountName,
    }),
    validateDestination: destination =>
        (destination.type === 'account' || destination.type === 'channel') &&
        isDailydevId(destination.id.trim()) &&
        (destination.name === null || destination.name.trim().length > 0),
}
