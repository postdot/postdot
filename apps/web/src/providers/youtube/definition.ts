import { postLooks } from '@postdot/post-look'
import { youtubeUploadConsent } from '@postdot/youtube/upload-consent'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { application } from './application'

export const youtubeProvider = {
    id: 'youtube',
    name: 'YouTube',
    suggestedName: 'YouTube',
    profileLabel: () => 'YouTube',
    editor: 'plain',
    application,
    applicationProvider: 'youtube',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        connection.destination?.name ??
        connection.externalAccountName ??
        connection.externalAccountId,
    connectionHint: m.youtube_channel_pick_hint,
    preview: postLooks.youtube,
    fieldLabels: {
        '/title': locale => m.youtube_video_title({}, { locale }),
        '/description': locale => m.youtube_video_description({}, { locale }),
        '/categoryId': locale => m.youtube_video_category({}, { locale }),
        '/privacy': locale => m.youtube_video_visibility({}, { locale }),
        '/madeForKids': locale => m.youtube_video_made_for_kids({}, { locale }),
        '/containsSyntheticMedia': locale => m.youtube_video_synthetic({}, { locale }),
        '/notifySubscribers': locale => m.youtube_video_notify({}, { locale }),
    },
    optionLabels: {
        '/categoryId': {
            '1': locale => m.youtube_category_film({}, { locale }),
            '2': locale => m.youtube_category_autos({}, { locale }),
            '10': locale => m.youtube_category_music({}, { locale }),
            '15': locale => m.youtube_category_pets({}, { locale }),
            '17': locale => m.youtube_category_sports({}, { locale }),
            '19': locale => m.youtube_category_travel({}, { locale }),
            '20': locale => m.youtube_category_gaming({}, { locale }),
            '22': locale => m.youtube_category_people({}, { locale }),
            '23': locale => m.youtube_category_comedy({}, { locale }),
            '24': locale => m.youtube_category_entertainment({}, { locale }),
            '25': locale => m.youtube_category_news({}, { locale }),
            '26': locale => m.youtube_category_howto({}, { locale }),
            '27': locale => m.youtube_category_education({}, { locale }),
            '28': locale => m.youtube_category_science({}, { locale }),
            '29': locale => m.youtube_category_nonprofits({}, { locale }),
        },
        '/privacy': {
            private: locale => m.youtube_private({}, { locale }),
            unlisted: locale => m.youtube_unlisted({}, { locale }),
            public: locale => m.youtube_public({}, { locale }),
        },
    },
    fields: [
        {
            kind: 'provider:youtube:consent',
            path: '/agreeToYouTubeUploadTerms',
            label: locale => m.youtube_consent_label({}, { locale }),
            supports: () => true,
            loadControl: () => import('./consent'),
            summarize: (value, target) =>
                target && typeof value === 'string' && value === youtubeUploadConsent(target)
                    ? m.editor_target_yes()
                    : m.editor_target_no(),
        },
    ],
} as const satisfies ProviderDefinition
