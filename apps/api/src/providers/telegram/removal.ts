import {
    deleteTelegramMessage,
    isTelegramChannelId,
    TELEGRAM_REMOVAL_WINDOW_MS,
} from '@postdot/telegram'

import { createRecordedItemRemoval } from '../recorded-item-removal'

export const telegramRemoval = createRecordedItemRemoval({
    id: 'telegram',
    checkEligibility: (target, now) => {
        if (target.publishedAt == null) {
            return {
                code: 'invalid_request',
                errorMessage: 'The time this Telegram post was sent could not be verified',
            }
        }
        return now >= target.publishedAt + TELEGRAM_REMOVAL_WINDOW_MS
            ? {
                  code: 'removal_window_expired',
                  errorMessage:
                      'Telegram only lets bots delete messages within 48 hours of sending',
              }
            : null
    },
    parseItem: (target, externalId) => {
        const [chatId, ids, extra] = externalId.split(':')
        if (
            target.destinationType !== 'channel' ||
            !chatId ||
            chatId !== target.destinationId ||
            !isTelegramChannelId(chatId) ||
            extra !== undefined ||
            !ids ||
            !/^\d+(,\d+){0,9}$/.test(ids)
        )
            return null
        const messageIds = ids.split(',').map(Number)
        if (messageIds.some(id => !Number.isSafeInteger(id) || id <= 0)) return null
        return { chatId, messageIds }
    },
    async removeItem({ chatId, messageIds }, input) {
        let allAlreadyGone = true
        for (const messageId of messageIds) {
            const outcome = await deleteTelegramMessage({ ...input, chatId, messageId })
            if (outcome.type !== 'removed') return outcome
            allAlreadyGone &&= outcome.alreadyGone === true
        }
        return allAlreadyGone ? { type: 'removed', alreadyGone: true } : { type: 'removed' }
    },
})
