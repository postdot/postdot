import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const micropubProvider = {
    id: 'micropub',
    name: 'Micropub',
    suggestedName: 'Micropub',
    validationMessages: {
        'micropub.text_blank': () => m.editor_field_micropub_text_blank(),
    },
    profileLabel: () => m.channel_micropub_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Micropub',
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
