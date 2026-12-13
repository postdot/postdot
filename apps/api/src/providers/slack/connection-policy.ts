import type { PublisherConnectionPolicy } from '@postdot/db'
import { isSlackChannelId, normalizeSlackTeamUrl } from '@postdot/slack'

export const slackPublisherConnectionPolicy: PublisherConnectionPolicy = {
    normalizeEndpointUrl(endpointUrl) {
        try {
            return normalizeSlackTeamUrl(endpointUrl)
        } catch {
            return null
        }
    },
    validateDestination: destination =>
        destination.type === 'channel' &&
        isSlackChannelId(destination.id.trim()) &&
        (destination.name === null || destination.name.trim().length > 0),
}
