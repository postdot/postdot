import { studioKey, type StudioMessageKey } from './studio-messages'

export type OptionField =
    | 'quotePostsEnabled'
    | 'meteredReadsEnabled'
    | 'communityManagementEnabled'
    | 'memberFeedReadEnabled'

export interface ApplicationOption {
    readonly field: OptionField
    readonly label: StudioMessageKey
    readonly hint: StudioMessageKey
    /** Off for as long as this other one is. */
    readonly needs?: OptionField
}

export interface ApplicationPlatform {
    /** Bluesky takes the address of a document, the others an identifier and a secret. */
    readonly kind: 'secret' | 'metadata'
    readonly clientLabel?: StudioMessageKey
    readonly secretLabel?: StudioMessageKey
    readonly numeric?: boolean
    readonly options: readonly ApplicationOption[]
}

/** What each network asks for, as Studio's forms do (`providers/<network>/application.tsx`). */
export const applicationPlatforms = {
    linkedin: {
        kind: 'secret',
        options: [
            {
                field: 'communityManagementEnabled',
                label: studioKey('provider_apps_linkedin_community_management_enabled'),
                hint: studioKey('provider_apps_linkedin_community_management_enabled_help'),
            },
            {
                field: 'memberFeedReadEnabled',
                label: studioKey('provider_apps_linkedin_member_feed_read_enabled'),
                hint: studioKey('provider_apps_linkedin_member_feed_read_enabled_help'),
                needs: 'communityManagementEnabled',
            },
        ],
    },
    bluesky: { kind: 'metadata', options: [] },
    x: {
        kind: 'secret',
        options: [
            {
                field: 'quotePostsEnabled',
                label: studioKey('provider_apps_x_quote_posts'),
                hint: studioKey('provider_apps_x_quote_posts_help'),
            },
            {
                field: 'meteredReadsEnabled',
                label: studioKey('provider_apps_x_metered_reads_enabled'),
                hint: studioKey('provider_apps_x_metered_reads_enabled_help'),
            },
        ],
    },
    instagram: {
        kind: 'secret',
        numeric: true,
        clientLabel: studioKey('provider_instagram_app_id'),
        secretLabel: studioKey('provider_instagram_app_secret'),
        options: [],
    },
    facebook: {
        kind: 'secret',
        numeric: true,
        clientLabel: studioKey('provider_facebook_app_id'),
        secretLabel: studioKey('provider_facebook_app_secret'),
        options: [],
    },
    youtube: { kind: 'secret', options: [] },
} as const satisfies Readonly<Record<string, ApplicationPlatform>>

export type PlatformId = keyof typeof applicationPlatforms
export const platformIds = Object.keys(applicationPlatforms) as readonly PlatformId[]
export const isPlatform = (id: string | null): id is PlatformId =>
    id !== null && Object.hasOwn(applicationPlatforms, id)
