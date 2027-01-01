import { postLooks } from '@postdot/post-look'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

export const tiktokProvider = {
    id: 'tiktok',
    name: 'TikTok',
    suggestedName: 'TikTok',
    profileLabel: () => m.channel_tiktok_profile(),
    editor: 'plain',
    validationMessages: {
        'tiktok.brand_toggles_conflict': () => m.tiktok_brand_toggles_conflict(),
    },
    fieldLabels: {
        '/title': locale => m.tiktok_field_title({}, { locale }),
        '/description': locale => m.tiktok_field_description({}, { locale }),
        '/privacyLevel': locale => m.tiktok_field_privacy({}, { locale }),
        '/disableComment': locale => m.tiktok_field_disable_comment({}, { locale }),
        '/disableDuet': locale => m.tiktok_field_disable_duet_label({}, { locale }),
        '/disableStitch': locale => m.tiktok_field_disable_stitch_label({}, { locale }),
        '/brandContentToggle': locale => m.tiktok_field_brand_content({}, { locale }),
        '/brandOrganicToggle': locale => m.tiktok_field_brand_organic_label({}, { locale }),
        '/isAigc': locale => m.tiktok_field_is_aigc_label({}, { locale }),
    },
    optionLabels: {
        '/privacyLevel': {
            PUBLIC_TO_EVERYONE: locale => m.tiktok_privacy_public_label({}, { locale }),
            MUTUAL_FOLLOW_FRIENDS: locale => m.tiktok_privacy_mutual_label({}, { locale }),
            FOLLOWER_OF_CREATOR: locale => m.tiktok_privacy_follower_label({}, { locale }),
            SELF_ONLY: locale => m.tiktok_privacy_self_label({}, { locale }),
        },
    },
    connectionFields: {
        accessToken: {
            label: m.provider_tiktok_access_token,
            help: m.provider_tiktok_access_token_help,
        },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        connection.destination?.name ??
        connection.externalAccountName ??
        connection.externalAccountId,
    preview: postLooks.tiktok,
} as const satisfies ProviderDefinition
