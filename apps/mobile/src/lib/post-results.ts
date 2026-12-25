import type { ProviderAnalyticsPage } from '@postdot/client'

import { studioKey, type StudioMessageKey } from './studio-messages'

export type PostReading = ProviderAnalyticsPage['observations'][number]

/**
 * What each network counts for a post, in the order Studio shows it
 * (`apps/web/src/providers/<id>/definition.ts`, kept level by `phone-parity.test.ts`).
 */
const views = studioKey('performance_views')
const reach = studioKey('performance_reach')
const likes = studioKey('performance_likes')
const replies = studioKey('performance_replies')
const comments = studioKey('performance_comments')
const shares = studioKey('performance_shares')
const saved = studioKey('performance_saved')
const clicks = studioKey('performance_clicks')
const quotes = studioKey('performance_quotes')
const reactions = studioKey('performance_reactions')

export interface PostMetric {
    readonly key: string
    readonly label: StudioMessageKey
}
const metrics = (entries: Readonly<Record<string, StudioMessageKey>>): readonly PostMetric[] =>
    Object.entries(entries).map(([key, label]) => ({ key, label }))

export const postMetrics: Readonly<Record<string, readonly PostMetric[]>> = {
    bluesky: metrics({
        likeCount: likes,
        replyCount: replies,
        repostCount: studioKey('performance_reposts'),
        quoteCount: quotes,
        bookmarkCount: studioKey('performance_bookmarks'),
    }),
    devto: metrics({ page_views: views, reactions, comments }),
    facebook: metrics({
        post_media_view: views,
        post_total_media_view_unique: reach,
        post_reactions_by_type_total: reactions,
        post_clicks: clicks,
    }),
    instagram: metrics({
        views,
        reach,
        likes,
        comments,
        shares,
        saved,
        total_interactions: studioKey('performance_interactions'),
    }),
    linkedin: metrics({
        impressionCount: views,
        uniqueImpressionsCount: reach,
        likeCount: likes,
        shareCount: shares,
        commentCount: comments,
        clickCount: clicks,
    }),
    mastodon: metrics({
        favourites_count: studioKey('performance_favourites'),
        reblogs_count: studioKey('performance_boosts'),
        replies_count: replies,
    }),
    x: metrics({
        impression_count: views,
        like_count: likes,
        reply_count: comments,
        retweet_count: shares,
        quote_count: quotes,
        bookmark_count: saved,
        url_link_clicks: clicks,
    }),
}

/** What to do first where a network's numbers are behind a switch or a paid read. */
export const metricsHelp: Readonly<Record<string, StudioMessageKey>> = {
    linkedin: studioKey('performance_linkedin_approval_required'),
    x: studioKey('performance_x_metered_reads_required'),
}

export interface MetricReading {
    readonly at: number
    readonly value: number
}

export interface PostResult extends PostMetric {
    readonly value: number
    /** Oldest first. A reading that failed is absent, never a zero. */
    readonly readings: readonly MetricReading[]
}

/** The numbers of a post, from every reading kept of it. A number nobody measured is left out. */
export function postResults(
    provider: string,
    observations: readonly PostReading[]
): { readonly results: readonly PostResult[]; readonly readAt: number | null } {
    const results: PostResult[] = []
    let readAt: number | null = null
    for (const metric of postMetrics[provider] ?? []) {
        const readings = observations
            .filter(
                item =>
                    item.metricName === metric.key &&
                    item.availability === 'measured' &&
                    item.value !== null
            )
            .map(item => ({ at: item.fetchedAt, value: item.value! }))
            .sort((one, two) => one.at - two.at)
        const latest = readings.at(-1)
        if (latest === undefined) continue
        readAt = Math.max(readAt ?? 0, latest.at)
        results.push({ ...metric, value: latest.value, readings })
    }
    return { results, readAt }
}

/** The points of a curve in a box, by true time. The bottom is zero, so a small rise looks small. */
export function curvePoints(
    readings: readonly MetricReading[],
    width: number,
    height: number
): readonly { readonly x: number; readonly y: number }[] {
    const first = readings[0]
    const last = readings.at(-1)
    if (first === undefined || last === undefined) return []
    const span = last.at - first.at
    const peak = Math.max(1, ...readings.map(({ value }) => value))
    return readings.map(({ at, value }) => ({
        x: span === 0 ? width : ((at - first.at) / span) * width,
        y: height - (value / peak) * height,
    }))
}
