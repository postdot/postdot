import { MEDIUM_MAX_CONTENT_LENGTH } from '@postdot/medium'
import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { MediumArticleTags } from './preview-metadata'

function mediumTextLimit(profile: unknown): number | null {
    if (typeof profile !== 'object' || profile === null || !('execution' in profile)) return null
    const execution = profile.execution
    if (typeof execution !== 'object' || execution === null || !('contractId' in execution)) {
        return null
    }
    return execution.contractId === 'medium' ? MEDIUM_MAX_CONTENT_LENGTH : null
}

export const mediumProvider = {
    id: 'medium',
    name: 'Medium',
    suggestedName: 'Medium',
    validationMessages: {
        'medium.text_blank': () => m.editor_field_medium_text_blank(),
        'medium.tag_invalid': () => m.editor_field_medium_tag_invalid(),
        'medium.tags_duplicate': () => m.editor_field_medium_tags_duplicate(),
        'medium.canonical_url_invalid': () => m.editor_field_medium_canonical_url_invalid(),
        'medium.publish_status_invalid': () => m.editor_field_medium_publish_status_invalid(),
        'medium.notify_followers_invalid': () => m.editor_field_medium_notify_followers_invalid(),
    },
    fieldLabels: {
        '/tags': locale => m.medium_field_tags_label({}, { locale }),
        '/canonical_url': locale => m.medium_field_canonical_url_label({}, { locale }),
        '/publish_status': locale => m.medium_field_publish_status_label({}, { locale }),
        '/notify_followers': locale => m.medium_field_notify_followers_label({}, { locale }),
    },
    profileLabel: () => m.channel_medium_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    textLimit: mediumTextLimit,
    connectionFields: {
        accessToken: {
            label: m.provider_medium_access_token,
            help: m.provider_medium_access_token_help,
        },
        publicationId: {
            label: m.provider_medium_publication_id_label,
            help: m.provider_medium_publication_id_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Medium',
            account:
                connection.destination?.name ??
                connection.destination?.id ??
                connection.externalAccountId,
        }),
    preview: {
        ...postLooks.medium,
        AfterTitle: MediumArticleTags,
    },
} as const satisfies ProviderDefinition
