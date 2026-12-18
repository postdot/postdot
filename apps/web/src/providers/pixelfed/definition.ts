import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const pixelfedProvider = {
    id: 'pixelfed',
    name: 'Pixelfed',
    suggestedName: 'Pixelfed',
    validationMessages: {
        'pixelfed.text_blank': () => m.editor_field_pixelfed_text_blank(),
        'pixelfed.accessibility_text_blank': () =>
            m.editor_field_pixelfed_accessibility_text_blank(),
        'pixelfed.accessibility_text_too_long': () =>
            m.editor_field_pixelfed_accessibility_text_too_long(),
        'pixelfed.visibility_invalid': () => m.editor_field_pixelfed_visibility(),
        'pixelfed.sensitive_invalid': () => m.editor_field_pixelfed_sensitive(),
        'pixelfed.spoiler_text_invalid': () => m.editor_field_pixelfed_content_warning(),
    },
    fieldLabels: {
        '/visibility': locale => m.pixelfed_field_visibility_label({}, { locale }),
        '/sensitive': locale => m.pixelfed_field_sensitive_label({}, { locale }),
        '/spoilerText': locale => m.pixelfed_field_spoiler_text_label({}, { locale }),
    },
    optionLabels: {
        '/visibility': {
            public: locale => m.pixelfed_visibility_public({}, { locale }),
            unlisted: locale => m.pixelfed_visibility_unlisted({}, { locale }),
            private: locale => m.pixelfed_visibility_private({}, { locale }),
        },
    },
    profileLabel: () => m.channel_pixelfed_profile(),
    editor: 'plain',
    textLimit: () => 2_000,
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Pixelfed',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: {
        layout: 'social',
        accountDriven: true,
        mosaic: 'tight',
    },
} as const satisfies ProviderDefinition
