import { isTelegramChannelId, telegramReaction } from '@postdot/telegram'

import {
    invalidPinTarget,
    reconnectToPin,
    resolvePinToken,
    type ProviderPin,
} from '../pin-contract'

export const telegramPlatformReaction: ProviderPin = {
    id: 'telegram',
    supportsRemotePin: true,
    async open(target, context) {
        const [chatId, ids, extra] = target.externalId.split(':')
        const messageId = Number(ids?.split(',')[0])
        const botId = Number(target.externalAccountId)
        if (
            target.destinationType !== 'channel' ||
            !chatId ||
            chatId !== target.destinationId ||
            !isTelegramChannelId(chatId) ||
            extra !== undefined ||
            !ids ||
            !/^\d+(,\d+){0,9}$/.test(ids) ||
            !Number.isSafeInteger(messageId) ||
            messageId <= 0 ||
            !Number.isSafeInteger(botId) ||
            botId <= 0
        )
            return invalidPinTarget()
        const token = await resolvePinToken(target, context)
        if (!token) return reconnectToPin()
        return {
            ...telegramReaction(chatId, messageId, token),
            // Telegram credentials are part of the path, which the shared HTTP tracer records.
            fetcher: (url, init) => fetch(url, init),
        }
    },
}
