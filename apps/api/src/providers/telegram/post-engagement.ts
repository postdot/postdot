import { isTelegramChannelId, telegramReaction, telegramRepost } from '@postdot/telegram'

import {
    invalidPinTarget,
    reconnectToPin,
    resolvePinToken,
    type ProviderPostEngagement,
} from '../pin-contract'

export function telegramPlatformEngagement(action: 'like' | 'repost'): ProviderPostEngagement {
    return {
        usesRepostReceipt: action === 'repost',
        id: 'telegram',
        supportsRemoteEngagement: true,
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
                ...(action === 'like'
                    ? telegramReaction(chatId, messageId, token)
                    : telegramRepost(chatId, messageId, token, target.actionReference ?? null)),
                // Telegram credentials are part of the path, which the shared HTTP tracer records.
                fetcher: (url, init) => fetch(url, init),
            }
        },
    }
}
