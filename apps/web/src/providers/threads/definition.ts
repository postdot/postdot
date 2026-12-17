import { countThreadsText } from '@postdot/threads/text'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const threadsProvider = {
    id: 'threads',
    name: 'Threads',
    suggestedName: 'Threads',
    validationMessages: {
        'threads.text_blank': () => m.editor_field_threads_text_blank(),
        'threads.content_required': () => m.editor_field_threads_content_required(),
        'threads.accessibility_text_blank': () => m.editor_field_threads_accessibility_text_blank(),
    },
    profileLabel: () => m.channel_threads_profile(),
    editor: 'plain',
    textLimit: () => 500,
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Threads',
            account:
                connection.destination?.name ??
                connection.destination?.id ??
                connection.externalAccountId,
        }),
    preview: {
        layout: 'social',
        accountDriven: true,
        text: { count: countThreadsText, unit: 'graphemes' },
        gallery: { maxVisible: 4 },
        linkCard: 'card',
    },
} as const satisfies ProviderDefinition
