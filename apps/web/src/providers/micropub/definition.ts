import { postLooks } from '@postdot/post-look'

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
    connectionFields: {
        endpointUrl: {
            label: m.provider_micropub_endpoint_url,
            help: m.provider_micropub_endpoint_url_help,
        },
        accessToken: {
            label: m.provider_micropub_access_token,
            help: m.provider_micropub_access_token_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Micropub',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: postLooks.micropub,
} as const satisfies ProviderDefinition
