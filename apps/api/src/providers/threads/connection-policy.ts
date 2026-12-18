import type { PublisherConnectionPolicy } from '@postdot/db'
import { isThreadsUserId } from '@postdot/threads'

export const threadsPublisherConnectionPolicy: PublisherConnectionPolicy = {
    defaultDestination: credential => ({
        type: 'account',
        id: credential.externalAccountId,
        name: credential.externalAccountName,
    }),
    validateDestination: destination =>
        destination.type === 'account' &&
        isThreadsUserId(destination.id.trim()) &&
        (destination.name === null || destination.name.trim().length > 0),
}
