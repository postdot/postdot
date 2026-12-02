import { deleteDiscordMessage, isDiscordChannelId } from '@postdot/discord'

import { createRecordedItemRemoval } from '../recorded-item-removal'

export const discordRemoval = createRecordedItemRemoval({
    id: 'discord',
    parseItem: (target, messageId) =>
        target.destinationType === 'channel' &&
        target.destinationId &&
        isDiscordChannelId(target.destinationId) &&
        isDiscordChannelId(messageId)
            ? { channelId: target.destinationId, messageId }
            : null,
    removeItem: (item, input) => deleteDiscordMessage({ ...input, ...item }),
})
