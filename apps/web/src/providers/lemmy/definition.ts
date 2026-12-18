import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const lemmyProvider = {
    id: 'lemmy',
    name: 'Lemmy',
    suggestedName: 'Lemmy',
    validationMessages: {
        'lemmy.text_blank': () => m.editor_field_lemmy_text_blank(),
    },
    profileLabel: () => m.channel_lemmy_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Lemmy',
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
    textLimit: () => 10_000,
} as const satisfies ProviderDefinition
