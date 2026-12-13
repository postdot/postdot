import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { MisskeyLocalOnlyBadge } from './preview-metadata'

export const misskeyProvider = {
    id: 'misskey',
    name: 'Misskey',
    suggestedName: 'Misskey',
    validationMessages: {
        'misskey.cw_invalid': () => m.editor_field_misskey_content_warning(),
        'misskey.local_only_invalid': () => m.editor_field_misskey_local_only(),
        'misskey.text_blank': () => m.editor_field_misskey_text_blank(),
        'misskey.visibility_invalid': () => m.editor_field_misskey_visibility(),
    },
    fieldLabels: {
        '/visibility': locale => m.misskey_field_visibility_label({}, { locale }),
        '/cw': locale => m.misskey_field_cw_label({}, { locale }),
        '/localOnly': locale => m.misskey_field_local_only_label({}, { locale }),
    },
    optionLabels: {
        '/visibility': {
            public: locale => m.misskey_visibility_public({}, { locale }),
            home: locale => m.misskey_visibility_home({}, { locale }),
            followers: locale => m.misskey_visibility_followers({}, { locale }),
        },
    },
    profileLabel: () => m.channel_misskey_profile(),
    editor: 'plain',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Misskey',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: {
        layout: 'social',
        accountDriven: true,
        mosaic: 'tight',
        BeforeTitle: MisskeyLocalOnlyBadge,
    },
} as const satisfies ProviderDefinition
