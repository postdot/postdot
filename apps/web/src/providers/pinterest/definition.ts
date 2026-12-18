import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { PinterestPinLink } from './preview-metadata'

export const pinterestProvider = {
    id: 'pinterest',
    name: 'Pinterest',
    suggestedName: 'Pinterest',
    validationMessages: {
        'pinterest.link_invalid': () => m.editor_field_pinterest_link_invalid(),
        'pinterest.text_blank': () => m.editor_field_pinterest_text_blank(),
    },
    fieldLabels: {
        '/link': locale => m.pinterest_field_link({}, { locale }),
        '/alt_text': locale => m.pinterest_field_alt_text({}, { locale }),
    },
    profileLabel: () => m.channel_pinterest_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Pinterest',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: {
        layout: 'article',
        accountDriven: true,
        mediaFirst: true,
        AfterTitle: PinterestPinLink,
    },
} as const satisfies ProviderDefinition
