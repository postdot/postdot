import { blueskyAccountMetricNames, blueskyContentMetricNames } from '@postdot/bluesky'
import { dailydevPostMetricNames } from '@postdot/dailydev'
import { instagramMediaMetricNames } from '@postdot/instagram'
import {
    linkedInMemberAccountMetrics,
    linkedInOrganizationAccountMetrics,
    linkedInPostMetrics,
} from '@postdot/linkedin'
import { mastodonAccountMetricNames } from '@postdot/mastodon'
import { xAccountMetrics, xPostMetrics } from '@postdot/x'

/**
 * Which engagement facts each analytics provider actually reports.
 *
 * The dashboard must not draw a zero for a number a platform never measured: a Bluesky post
 * has likes but no impressions, Mastodon has no reach at all, and X hides impressions behind
 * a private-metrics scope. This catalog is the one place that says so, so a panel can render
 * "not reported by this platform" instead of a zero and an empty chart.
 *
 * A role is present only when a metric name carries it today, and the name is taken from the
 * provider package wherever one is exported, so a rename breaks the type check or the drift
 * test instead of silently leaving a hole in the dashboard.
 */

export const analyticsMetricRoles = [
    'interactions',
    'likes',
    'comments',
    'shares',
    'saves',
    'clicks',
    'impressions',
    'reach',
    'followers',
] as const
export type AnalyticsMetricRole = (typeof analyticsMetricRoles)[number]

export interface ProviderMetricAvailability {
    readonly provider: string
    readonly name: string
    /** Content-level metrics: one publication. */
    readonly publicationMetrics: readonly {
        readonly role: AnalyticsMetricRole
        readonly metricName: string
    }[]
    /** Account-level metrics: the channel as a whole. */
    readonly accountMetrics: readonly {
        readonly role: AnalyticsMetricRole
        readonly metricName: string
    }[]
    /** Roles this platform never reports, whatever the content. */
    readonly missingRoles: readonly AnalyticsMetricRole[]
}

function roles(
    entries: readonly { readonly role: AnalyticsMetricRole; readonly metricName: string }[]
): readonly { readonly role: AnalyticsMetricRole; readonly metricName: string }[] {
    return entries
}

function missingRoles(present: readonly { readonly role: AnalyticsMetricRole }[]) {
    const presentRoles = new Set(present.map(entry => entry.role))
    return analyticsMetricRoles.filter(role => !presentRoles.has(role))
}

function catalogEntry(input: {
    readonly provider: string
    readonly name: string
    readonly publicationMetrics: readonly { role: AnalyticsMetricRole; metricName: string }[]
    readonly accountMetrics: readonly { role: AnalyticsMetricRole; metricName: string }[]
}): ProviderMetricAvailability {
    const all = [...input.publicationMetrics, ...input.accountMetrics]
    return {
        provider: input.provider,
        name: input.name,
        publicationMetrics: roles(input.publicationMetrics),
        accountMetrics: roles(input.accountMetrics),
        missingRoles: missingRoles(all),
    }
}

/** The eight providers whose insights Postdot can collect today. */
export const providerMetricCatalog: readonly ProviderMetricAvailability[] = [
    catalogEntry({
        provider: 'bluesky',
        name: 'Bluesky',
        publicationMetrics: [
            { role: 'likes', metricName: 'likeCount' },
            { role: 'comments', metricName: 'replyCount' },
            { role: 'shares', metricName: 'repostCount' },
            { role: 'saves', metricName: 'bookmarkCount' },
        ],
        accountMetrics: [{ role: 'followers', metricName: 'followersCount' }],
    }),
    catalogEntry({
        provider: 'mastodon',
        name: 'Mastodon',
        publicationMetrics: [
            { role: 'likes', metricName: 'favourites_count' },
            { role: 'comments', metricName: 'replies_count' },
            { role: 'shares', metricName: 'reblogs_count' },
        ],
        accountMetrics: [{ role: 'followers', metricName: 'followers_count' }],
    }),
    catalogEntry({
        provider: 'x',
        name: 'X',
        publicationMetrics: [
            { role: 'impressions', metricName: 'impression_count' },
            { role: 'likes', metricName: 'like_count' },
            { role: 'comments', metricName: 'reply_count' },
            { role: 'shares', metricName: 'retweet_count' },
            { role: 'saves', metricName: 'bookmark_count' },
            { role: 'clicks', metricName: 'url_link_clicks' },
        ],
        accountMetrics: [{ role: 'followers', metricName: 'followers_count' }],
    }),
    catalogEntry({
        provider: 'linkedin',
        name: 'LinkedIn',
        publicationMetrics: [
            { role: 'impressions', metricName: 'impressionCount' },
            { role: 'reach', metricName: 'uniqueImpressionsCount' },
            { role: 'likes', metricName: 'likeCount' },
            { role: 'comments', metricName: 'commentCount' },
            { role: 'shares', metricName: 'shareCount' },
            { role: 'clicks', metricName: 'clickCount' },
        ],
        accountMetrics: [{ role: 'followers', metricName: 'followersCount' }],
    }),
    catalogEntry({
        provider: 'instagram',
        name: 'Instagram',
        publicationMetrics: [
            { role: 'impressions', metricName: 'views' },
            { role: 'reach', metricName: 'reach' },
            { role: 'likes', metricName: 'likes' },
            { role: 'comments', metricName: 'comments' },
            { role: 'shares', metricName: 'shares' },
            { role: 'saves', metricName: 'saved' },
        ],
        // Instagram insights carry no follower total, so the dashboard says so.
        accountMetrics: [],
    }),
    catalogEntry({
        provider: 'facebook',
        name: 'Facebook',
        publicationMetrics: [
            { role: 'impressions', metricName: 'post_media_view' },
            { role: 'reach', metricName: 'post_total_media_view_unique' },
            { role: 'likes', metricName: 'post_reactions_by_type_total' },
            { role: 'clicks', metricName: 'post_clicks' },
        ],
        accountMetrics: [{ role: 'followers', metricName: 'page_follows' }],
    }),
    catalogEntry({
        provider: 'dailydev',
        name: 'daily.dev',
        publicationMetrics: [
            { role: 'impressions', metricName: 'impressions' },
            { role: 'reach', metricName: 'reach' },
            { role: 'clicks', metricName: 'clicks' },
            { role: 'likes', metricName: 'upvotes' },
            { role: 'comments', metricName: 'comments' },
            { role: 'saves', metricName: 'bookmarks' },
            { role: 'shares', metricName: 'shares' },
        ],
        accountMetrics: [],
    }),
    catalogEntry({
        provider: 'devto',
        name: 'DEV Community',
        publicationMetrics: [
            { role: 'impressions', metricName: 'page_views' },
            { role: 'likes', metricName: 'reactions' },
            { role: 'comments', metricName: 'comments' },
        ],
        accountMetrics: [],
    }),
]

/**
 * Every number an export lists for one publication, in the order Studio shows them. A metric
 * that was not collected is still listed, so a gap is seen instead of missed.
 */
export const publicationMetricNames: Readonly<Record<string, readonly string[]>> = {
    bluesky: blueskyContentMetricNames,
    mastodon: ['favourites_count', 'reblogs_count', 'replies_count'],
    x: xPostMetrics,
    linkedin: linkedInPostMetrics,
    instagram: instagramMediaMetricNames,
    facebook: [
        'post_media_view',
        'post_total_media_view_unique',
        'post_reactions_by_type_total',
        'post_clicks',
    ],
    dailydev: dailydevPostMetricNames,
    devto: ['page_views', 'reactions', 'comments'],
}

export function providerMetrics(provider: string): ProviderMetricAvailability | null {
    return providerMetricCatalog.find(entry => entry.provider === provider) ?? null
}

/**
 * The metric names each provider package declares, used by the drift test. Kept next to the
 * catalog so a provider that adds a metric without updating the catalog fails a test.
 */
export const declaredProviderMetricNames: Readonly<Record<string, readonly string[]>> = {
    bluesky: [...blueskyContentMetricNames, ...blueskyAccountMetricNames],
    dailydev: [...dailydevPostMetricNames],
    mastodon: [...mastodonAccountMetricNames],
    x: [...xPostMetrics, ...xAccountMetrics],
    linkedin: [
        ...linkedInPostMetrics,
        ...linkedInMemberAccountMetrics,
        ...linkedInOrganizationAccountMetrics,
    ],
    instagram: [...instagramMediaMetricNames],
}
