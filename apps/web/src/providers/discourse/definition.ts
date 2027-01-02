import { postLooks } from '@postdot/post-look'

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
    connectionFields: {
        siteUrl: { label: m.provider_discourse_site_url, help: m.provider_discourse_site_url_help },
        apiUsername: {
            label: m.provider_discourse_api_username,
            help: m.provider_discourse_api_username_help,
        },
        apiKey: { label: m.provider_discourse_api_key, help: m.provider_discourse_api_key_help },
        categoryId: {
            label: m.provider_discourse_category_id,
            help: m.provider_discourse_category_id_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Discourse',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: postLooks.discourse,
} as const satisfies ProviderDefinition
