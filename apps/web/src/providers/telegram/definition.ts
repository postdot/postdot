import { postLooks } from '@postdot/post-look'
import { TELEGRAM_REMOVAL_WINDOW_MS } from '@postdot/telegram'
import { readTelegramPoll } from '@postdot/telegram/poll'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { isTelegramPollProfile } from './poll'
import { telegramPollDuration } from './poll-format'
import { TelegramPollPreview } from './poll-preview'
import { telegramTextLimit } from './text-rules'

export const telegramProvider = {
    id: 'telegram',
    name: 'Telegram',
    suggestedName: 'Telegram',
    supportsRemoteRemoval: true,
    supportsRemotePin: true,
    engagementLabel: (action, active) =>
        action === 'like'
            ? active
                ? m.publication_engagement_remove_thumbs_up()
                : m.publication_engagement_react_thumbs_up()
            : active
              ? m.publication_engagement_telegram_delete_forward()
              : m.publication_engagement_telegram_forward(),
    supportsRemoteEdit: true,
    remoteEditUnavailable: content =>
        content.poll != null ? m.publication_edit_poll_unavailable() : undefined,
    remoteRemovalWindow: {
        durationMs: TELEGRAM_REMOVAL_WINDOW_MS,
        unavailable: () => m.publication_telegram_removal_unavailable(),
    },
    remoteRemovalNote: () => m.publication_telegram_removal_note(),
    profileLabel: () => m.channel_telegram_profile(),
    editor: 'plain',
    textLimit: telegramTextLimit,
    fields: [
        {
            kind: 'provider:telegram:poll',
            path: '/poll',
            label: locale => m.poll_title({}, { locale }),
            supports: isTelegramPollProfile,
            loadControl: () =>
                import('./poll-control').then(module => ({ default: module.TelegramPollControl })),
            summarize: value => {
                const poll = readTelegramPoll(value)
                return poll
                    ? [
                          ...poll.options.map((option, index) => `${index + 1}. ${option}`),
                          m.telegram_poll_anonymous(),
                          ...(poll.multiple ? [m.poll_multiple()] : []),
                          poll.openPeriod === undefined
                              ? m.telegram_poll_no_closing()
                              : m.poll_closes_after({
                                    duration: telegramPollDuration(poll.openPeriod),
                                }),
                      ].join('\n')
                    : '-'
            },
        },
    ],
    connectionFields: {
        botToken: { label: m.provider_bot_token, help: m.provider_telegram_token_help },
        chatReference: { label: m.provider_telegram_channel_id },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_channel({
            provider: 'Telegram',
            account:
                connection.destination?.name ??
                connection.destination?.id ??
                connection.externalAccountId,
        }),
    preview: {
        ...postLooks.telegram,
        Poll: TelegramPollPreview,
    },
} as const satisfies ProviderDefinition
