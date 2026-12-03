import {
    isTelegramChannelId,
    telegramEditRequest,
    TELEGRAM_MAX_CAPTION_LENGTH,
    TELEGRAM_MAX_TEXT_LENGTH,
} from '@postdot/telegram'

import { describeText, editFailure, type ProviderEdit } from '../edit-contract'

function hasMedia(content: Readonly<Record<string, unknown>>) {
    return Array.isArray(content.media) && content.media.length > 0
}

export const telegramEdit: ProviderEdit = {
    id: 'telegram',
    supportsRemoteEdit: true,
    describe(source) {
        if (source.content.poll != null)
            return { error: 'Telegram does not let bots edit a published poll' }
        const caption = hasMedia(source.content)
        return describeText(
            source,
            caption ? TELEGRAM_MAX_CAPTION_LENGTH : TELEGRAM_MAX_TEXT_LENGTH,
            caption ? 'caption' : undefined
        )
    },
    prepareRequest(target, token, content) {
        const [chatId, ids, extra] = target.externalId.split(':')
        const messageId = Number(ids?.split(',')[0])
        if (
            target.destinationType !== 'channel' ||
            !chatId ||
            chatId !== target.destinationId ||
            !isTelegramChannelId(chatId) ||
            extra !== undefined ||
            !ids ||
            !/^\d+(,\d+){0,9}$/.test(ids) ||
            !Number.isSafeInteger(messageId) ||
            messageId <= 0
        ) {
            return editFailure(
                'invalid_request',
                'The recorded Telegram message or channel is invalid'
            )
        }
        // The caption of an album belongs to its first message.
        return telegramEditRequest(
            chatId,
            messageId,
            token,
            content.text!,
            hasMedia(target.content)
        )
    },
}
