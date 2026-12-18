import type { PublisherConnectionPolicy } from '@postdot/db'
import { isPinterestBoardId } from '@postdot/pinterest'

export const pinterestPublisherConnectionPolicy: PublisherConnectionPolicy = {
    validateDestination: destination =>
        destination.type === 'channel' &&
        isPinterestBoardId(destination.id.trim()) &&
        (destination.name === null || destination.name.trim().length > 0),
}
