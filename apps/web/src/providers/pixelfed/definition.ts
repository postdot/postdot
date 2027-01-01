import { postLooks } from '@postdot/post-look'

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
    connectionFields: {
        instanceUrl: {
            label: m.provider_pixelfed_instance_url,
            help: m.provider_pixelfed_instance_url_help,
        },
        accessToken: {
            label: m.provider_pixelfed_access_token,
            help: m.provider_pixelfed_access_token_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Pixelfed',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: postLooks.pixelfed,
} as const satisfies ProviderDefinition
