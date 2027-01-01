import { postLooks } from '@postdot/post-look'
import { REDDIT_MAX_TEXT_LENGTH } from '@postdot/reddit'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

function redditTextLimit(profile: unknown): number | null {
    if (typeof profile !== 'object' || profile === null || !('execution' in profile)) return null
    const execution = profile.execution
    if (typeof execution !== 'object' || execution === null || !('contractId' in execution)) {
        return null
    }
    return execution.contractId === 'reddit' ? REDDIT_MAX_TEXT_LENGTH : null
}

export const redditProvider = {
    id: 'reddit',
    name: 'Reddit',
    suggestedName: 'Reddit',
    validationMessages: {
        'reddit.text_blank': () => m.editor_field_reddit_text_blank(),
        'reddit.text_too_long': () => m.editor_field_reddit_text_too_long(),
        'reddit.url_invalid': () => m.editor_field_reddit_url_invalid(),
        'reddit.flair_id_invalid': () => m.editor_field_reddit_flair_id_invalid(),
        'reddit.nsfw_invalid': () => m.editor_field_reddit_nsfw_invalid(),
        'reddit.spoiler_invalid': () => m.editor_field_reddit_spoiler_invalid(),
    },
    fieldLabels: {
        '/url': locale => m.reddit_field_url_label({}, { locale }),
        '/flairId': locale => m.reddit_field_flair_id_label({}, { locale }),
        '/nsfw': locale => m.reddit_field_nsfw_label({}, { locale }),
        '/spoiler': locale => m.reddit_field_spoiler_label({}, { locale }),
    },
    profileLabel: () => m.channel_reddit_profile(),
    authoring: { preserveEmptyHeadline: true },
    editor: 'article',
    textLimit: redditTextLimit,
    connectionFields: {
        accessToken: {
            label: m.provider_reddit_access_token,
            help: m.provider_reddit_access_token_help,
        },
        subreddit: {
            label: m.provider_reddit_subreddit_label,
            help: m.provider_reddit_subreddit_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_channel({
            provider: 'Reddit',
            account:
                connection.destination?.name ??
                connection.destination?.id ??
                connection.externalAccountId,
        }),
    preview: postLooks.reddit,
} as const satisfies ProviderDefinition
