import { discordPin, isDiscordChannelId } from '@postdot/discord'

import {
    invalidPinTarget,
    reconnectToPin,
    resolvePinToken,
    type ProviderPin,
} from '../pin-contract'

export const discordPlatformPin: ProviderPin = {
    id: 'discord',
    supportsRemotePin: true,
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
            ? discordPin(target.destinationId, target.externalId, target.externalAccountId, token)
            : reconnectToPin()
    },
}
