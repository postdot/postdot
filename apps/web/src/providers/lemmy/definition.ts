import { postLooks } from '@postdot/post-look'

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
    connectionFields: {
        instanceUrl: {
            label: m.provider_lemmy_installation_url,
            help: m.provider_lemmy_installation_url_help,
        },
        accessToken: {
            label: m.provider_lemmy_access_token,
            help: m.provider_lemmy_access_token_help,
        },
        communityName: {
            label: m.provider_lemmy_community_name,
            help: m.provider_lemmy_community_name_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Lemmy',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: postLooks.lemmy,
    textLimit: () => 10_000,
} as const satisfies ProviderDefinition
