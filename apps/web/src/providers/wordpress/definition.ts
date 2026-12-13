import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { WordPressArticleStatus } from './preview-metadata'

export const wordpressProvider = {
    id: 'wordpress',
    name: 'WordPress',
    suggestedName: 'WordPress',
    validationMessages: {
        'wordpress.slug_invalid': () => m.editor_field_wordpress_url(),
        'wordpress.status_invalid': () => m.editor_field_wordpress_status(),
        'wordpress.text_blank': () => m.editor_field_wordpress_text_blank(),
    },
    fieldLabels: {
        '/excerpt': locale => m.wordpress_field_excerpt_label({}, { locale }),
        '/status': locale => m.wordpress_field_status({}, { locale }),
    },
    optionLabels: {
        '/status': {
            draft: locale => m.wordpress_status_draft({}, { locale }),
            publish: locale => m.wordpress_status_publish({}, { locale }),
        },
    },
    profileLabel: () => m.channel_wordpress_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'WordPress',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: {
        layout: 'article',
        accountDriven: true,
        mediaFirst: true,
        BeforeTitle: WordPressArticleStatus,
    },
} as const satisfies ProviderDefinition
