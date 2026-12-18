import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { HashnodeArticleTags } from './preview-metadata'

export const hashnodeProvider = {
    id: 'hashnode',
    name: 'Hashnode',
    suggestedName: 'Hashnode',
    validationMessages: {
        'hashnode.original_url_invalid': () => m.editor_field_hashnode_original_url(),
        'hashnode.tag_invalid': () => m.editor_field_hashnode_tag(),
        'hashnode.tags_duplicate': () => m.editor_field_hashnode_tags_duplicate(),
        'hashnode.text_blank': () => m.editor_field_hashnode_text_blank(),
    },
    fieldLabels: {
        '/tags': locale => m.hashnode_field_tags({}, { locale }),
        '/subtitle': locale => m.hashnode_field_subtitle_label({}, { locale }),
        '/original_article_url': locale => m.hashnode_field_original_url_label({}, { locale }),
    },
    profileLabel: () => m.channel_hashnode_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Hashnode',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: {
        layout: 'article',
        accountDriven: true,
        mediaFirst: true,
        AfterTitle: HashnodeArticleTags,
    },
} as const satisfies ProviderDefinition
