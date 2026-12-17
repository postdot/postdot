import * as m from '@/paraglide/messages.js'

import type { PersonalChannelDescriptor } from '../ntfy/personal-channel'

export const telegramPersonalChannel: PersonalChannelDescriptor = {
    id: 'telegram',
    kind: 'form',
    label: m.personal_notifications_channel_telegram,
    fields: [
        {
            key: 'secret',
            label: m.personal_notifications_telegram_token,
            secret: true,
            requiredMessage: m.personal_notifications_telegram_token_required,
        },
        {
            key: 'chatId',
            label: m.personal_notifications_telegram_chat_label,
            requiredMessage: m.personal_notifications_telegram_chat_required,
        },
    ],
    summary(configuration) {
        return `${m.personal_notifications_telegram_chat_label()} ${configuration.chatId ?? ''}`.trim()
    },
}
