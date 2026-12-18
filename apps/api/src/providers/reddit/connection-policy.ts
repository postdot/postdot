import type { PublisherConnectionPolicy } from '@postdot/db'
import { isRedditSubreddit } from '@postdot/reddit'

export const redditPublisherConnectionPolicy: PublisherConnectionPolicy = {
    validateDestination: destination =>
        destination.type === 'channel' &&
        isRedditSubreddit(destination.id.trim()) &&
        (destination.name === null || destination.name.trim().length > 0),
}
