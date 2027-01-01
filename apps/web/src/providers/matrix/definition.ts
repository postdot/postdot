import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const matrixProvider = {
    id: 'matrix',
    name: 'Matrix',
    suggestedName: 'Matrix',
    validationMessages: {
        'matrix.text_blank': () => m.editor_field_matrix_text_blank(),
    },
    profileLabel: () => m.channel_matrix_profile(),
    editor: 'plain',
    connectionFields: {
        homeserverUrl: {
            label: m.provider_matrix_homeserver_url,
            help: m.provider_matrix_homeserver_url_help,
        },
        roomId: { label: m.provider_matrix_room_id, help: m.provider_matrix_room_help },
        accessToken: {
            label: m.provider_matrix_access_token,
            help: m.provider_matrix_access_token_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_channel({
            provider: 'Matrix',
            account:
                connection.destination?.name ??
                connection.destination?.id ??
                connection.externalAccountId,
        }),
    preview: postLooks.matrix,
} as const satisfies ProviderDefinition
