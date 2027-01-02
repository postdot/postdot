import { postLooks } from '@postdot/post-look'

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
    connectionFields: {
        publicationHost: {
            label: m.provider_hashnode_publication_host,
            help: m.provider_hashnode_publication_host_help,
        },
        accessToken: {
            label: m.provider_hashnode_access_token,
            help: m.provider_hashnode_access_token_help,
        },
    },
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
        ...postLooks.hashnode,
        AfterTitle: HashnodeArticleTags,
    },
} as const satisfies ProviderDefinition
