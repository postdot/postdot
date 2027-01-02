import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { GhostArticleStatus, GhostArticleTags } from './preview-metadata'

export const ghostProvider = {
    id: 'ghost',
    name: 'Ghost',
    suggestedName: 'Ghost',
    validationMessages: {
        'ghost.status_invalid': () => m.editor_field_ghost_status(),
        'ghost.tag_invalid': () => m.editor_field_ghost_tag(),
        'ghost.tags_duplicate': () => m.editor_field_ghost_tags_duplicate(),
        'ghost.text_blank': () => m.editor_field_ghost_text_blank(),
    },
    fieldLabels: {
        '/tags': locale => m.ghost_field_tags({}, { locale }),
        '/custom_excerpt': locale => m.ghost_field_excerpt_label({}, { locale }),
        '/status': locale => m.ghost_field_status({}, { locale }),
    },
    optionLabels: {
        '/status': {
            draft: locale => m.ghost_status_draft({}, { locale }),
            published: locale => m.ghost_status_published({}, { locale }),
        },
    },
    profileLabel: () => m.channel_ghost_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    connectionFields: {
        siteUrl: { label: m.provider_ghost_site_url, help: m.provider_ghost_site_url_help },
        adminApiKey: {
            label: m.provider_ghost_admin_api_key,
            help: m.provider_ghost_admin_api_key_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Ghost',
            account:
                connection.destination?.name ??
                connection.endpointUrl ??
                connection.externalAccountId,
        }),
    preview: {
        ...postLooks.ghost,
        BeforeTitle: GhostArticleStatus,
        AfterTitle: GhostArticleTags,
    },
} as const satisfies ProviderDefinition
