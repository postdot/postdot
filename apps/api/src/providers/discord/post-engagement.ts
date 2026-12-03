import { discordEngagement, isDiscordChannelId } from '@postdot/discord'

import {
    invalidPinTarget,
    reconnectToPin,
    resolvePinToken,
    type ProviderPostEngagement,
} from '../pin-contract'

export function discordPlatformEngagement(action: 'like' | 'repost'): ProviderPostEngagement {
    return {
        canUndo: action === 'like',
        id: 'discord',
        supportsRemoteEngagement: true,
        async open(target, context) {
            if (
                target.destinationType !== 'channel' ||
                !target.destinationId ||
                !isDiscordChannelId(target.destinationId) ||
                !isDiscordChannelId(target.externalId) ||
                !isDiscordChannelId(target.externalAccountId)
            )
                return invalidPinTarget()
            const token = await resolvePinToken(target, context)
            return token
                ? discordEngagement(target.destinationId, target.externalId, token, action)
                : reconnectToPin()
        },
    }
}
