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
    preview: { layout: 'social', accountDriven: false },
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
