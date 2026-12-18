import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const discourseProvider = {
    id: 'discourse',
    name: 'Discourse',
    suggestedName: 'Discourse',
    validationMessages: {
        'discourse.text_blank': () => m.editor_field_discourse_text_blank(),
    },
    profileLabel: () => m.channel_discourse_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Discourse',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: {
        layout: 'article',
        accountDriven: true,
        mediaFirst: true,
    },
} as const satisfies ProviderDefinition
