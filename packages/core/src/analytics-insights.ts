import {
    bestTimeMinimumPublications,
    bestTimeMinimumSlotSample,
    bestTimeWindowDays,
    zonedWeekdayHour,
    type BestTimePublication,
    type BestTimeSlot,
} from './best-time'
import {
    weeklyDigestEngagementLabel,
    type WeeklyDigestCandidateMetric,
    type WeeklyDigestEngagementLabel,
} from './weekly-digest'

/**
 * The reads the Performance surface needs beyond the delivery projection: which publications
 * did best in a period, the weekday x hour response matrix, and the bounded sample facts a
 * panel has to state instead of drawing a zero.
 */

/** The most publications a ranked read returns by default, and the ceiling any caller gets. */
export const analyticsTopPublicationsDefaultLimit = 8
export const analyticsTopPublicationsMaximumLimit = 50

export interface AnalyticsPublicationSignal {
    /** The shared engagement group that ranked the publication. */
    readonly label: WeeklyDigestEngagementLabel
    /** The provider metric the value came from, so a row can name it. */
    readonly metricName: string
    readonly value: number
}

export interface AnalyticsTopPublicationCandidate {
    readonly publicationId: string
    readonly postId: string
    readonly title: string | null
    readonly channelId: string
    readonly channelName: string
    readonly publishedAt: number
    /** Latest measured value per metric; a metric the provider did not report is absent. */
    readonly metrics: readonly WeeklyDigestCandidateMetric[]
}

export interface AnalyticsTopPublication {
    readonly publicationId: string
    readonly postId: string
    readonly title: string | null
    readonly channelId: string
    readonly channelName: string
    readonly publishedAt: number
    readonly signal: AnalyticsPublicationSignal
}

export interface RankedAnalyticsPublications {
    readonly publications: readonly AnalyticsTopPublication[]
    /** Publications in the period that carry a measured signal. */
    readonly measured: number
    /** Publications in the period that carry no measured signal, so a panel can say how many. */
    readonly unmeasured: number
}

/**
 * Rank the publications of a period by the strongest shared engagement signal each one
 * reports, the rule the weekly digest already uses: the first measured group in
 * interactions → likes → comments → shares → saved → clicks → views, then the value inside
 * that group. Two posts on different platforms compare on that shared vocabulary, never on a
 * provider's own scale. A post the providers did not measure is counted, never ranked as zero.
 */
export function rankAnalyticsPublications(
    candidates: readonly AnalyticsTopPublicationCandidate[],
    options: { readonly limit?: number } = {}
): RankedAnalyticsPublications {
    const limit = Math.max(
        0,
        Math.min(
            analyticsTopPublicationsMaximumLimit,
            Math.trunc(options.limit ?? analyticsTopPublicationsDefaultLimit)
        )
    )
    const scored: {
        readonly candidate: AnalyticsTopPublicationCandidate
        readonly signal: AnalyticsPublicationSignal
        readonly rank: number
    }[] = []
    let unmeasured = 0
    for (const candidate of candidates) {
        const signal = strongestPublicationSignal(candidate.metrics)
        if (signal === null) {
            unmeasured += 1
            continue
        }
        scored.push({
            candidate,
            signal,
            rank: weeklyDigestGroupRank(signal.label),
        })
    }
    scored.sort(
        (left, right) =>
            left.rank - right.rank ||
            right.signal.value - left.signal.value ||
            right.candidate.publishedAt - left.candidate.publishedAt ||
            left.candidate.publicationId.localeCompare(right.candidate.publicationId)
    )
    return {
        publications: scored.slice(0, limit).map(entry => ({
            publicationId: entry.candidate.publicationId,
            postId: entry.candidate.postId,
            title: entry.candidate.title,
            channelId: entry.candidate.channelId,
            channelName: entry.candidate.channelName,
            publishedAt: entry.candidate.publishedAt,
            signal: entry.signal,
        })),
        measured: scored.length,
        unmeasured,
    }
}

function weeklyDigestGroupRank(label: WeeklyDigestEngagementLabel): number {
    const order: readonly WeeklyDigestEngagementLabel[] = [
        'interactions',
        'likes',
        'comments',
        'shares',
        'saved',
        'clicks',
        'views',
    ]
    return order.indexOf(label)
}

/**
 * The strongest shared signal a publication reports, read through the same group table the
 * digest ranks by. Kept here so the ranked read and the best-time matrix cannot drift apart.
 */
export function strongestPublicationSignal(
    metrics: readonly WeeklyDigestCandidateMetric[]
): AnalyticsPublicationSignal | null {
    const order: readonly WeeklyDigestEngagementLabel[] = [
        'interactions',
        'likes',
        'comments',
        'shares',
        'saved',
        'clicks',
        'views',
    ]
    for (const label of order) {
        let best: { metricName: string; value: number } | null = null
        for (const metric of metrics) {
            if (weeklyDigestEngagementLabel(metric.metricName) !== label) continue
            if (metric.value === null || !Number.isFinite(metric.value)) continue
            if (best === null || metric.value > best.value) {
                best = { metricName: metric.metricName, value: metric.value }
            }
        }
        if (best !== null) return { label, ...best }
    }
    return null
}

const dayMs = 24 * 60 * 60 * 1000

function median(values: readonly number[]): number {
    const sorted = [...values].sort((left, right) => left - right)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 0
        ? (sorted[middle - 1]! + sorted[middle]!) / 2
        : sorted[middle]!
}

/** Hours a matrix cell may pool. One hour is the finest grid the panel ever draws. */
export const bestTimeMatrixBucketHours = [1, 2, 3] as const
export type BestTimeMatrixBucketHours = (typeof bestTimeMatrixBucketHours)[number]

/** Below this many measured posts, pooling three hours is the only honest grid. */
export const bestTimeMatrixFineGridSample = 90

/** Below this many measured posts, two hours pool; three otherwise. */
export const bestTimeMatrixMediumGridSample = 30

export interface BestTimeMatrixCell {
    /** 0 = Sunday … 6 = Saturday, in the project time zone. */
    readonly weekday: number
    /** The first hour of the pooled band, in the project time zone. */
    readonly hour: number
    /** Median engagement in the cell over the channel's median engagement. */
    readonly score: number
    readonly sampleSize: number
}

export interface BestTimeMatrix {
    readonly timeZone: string
    readonly status: 'ok' | 'insufficient'
    /** Hours pooled per column, stated by the panel. */
    readonly bucketHours: BestTimeMatrixBucketHours
    /** Posts with a measured signal inside the window. */
    readonly sampleSize: number
    /** Cells that reached the minimum sample, in grid order. Empty when insufficient. */
    readonly cells: readonly BestTimeMatrixCell[]
    /** The three best slots, for the line beside the grid. */
    readonly bestSlots: readonly BestTimeSlot[]
}

/**
 * The weekday x hour response matrix for one channel.
 *
 * The score is the same rule the three-slot hint uses: median engagement in the cell over the
 * channel's median engagement, so 1.0 is a typical post. The difference is coverage: the hint
 * names three slots and stays silent about the rest, while a matrix has to say what it knows
 * per cell and what it does not, which is why cells carry their own sample size and cells under
 * the minimum sample are absent rather than drawn as zero.
 *
 * Pooling is decided from the data, not by the caller: a channel with 40 measured posts cannot
 * fill hourly cells, so the read pools two or three hours and states the band it used. Threading
 * `bucketHours` through lets a caller ask for a coarser grid deliberately.
 */
export function scoreBestTimeMatrix(
    publications: readonly BestTimePublication[],
    timeZone: string,
    now: number,
    options: {
        readonly bucketHours?: BestTimeMatrixBucketHours
        readonly windowDays?: number
        readonly minimumPublications?: number
        readonly minimumSlotSample?: number
        readonly bestSlotCount?: number
    } = {}
): BestTimeMatrix {
    const windowDays = options.windowDays ?? bestTimeWindowDays
    const minimumPublications = options.minimumPublications ?? bestTimeMinimumPublications
    const minimumSlotSample = options.minimumSlotSample ?? bestTimeMinimumSlotSample
    const from = now - windowDays * dayMs
    const measured = publications.filter(
        publication =>
            publication.publishedAt >= from &&
            publication.publishedAt <= now &&
            publication.engagement !== null &&
            Number.isFinite(publication.engagement)
    )
    const bucketHours = options.bucketHours ?? recommendedBestTimeBucketHours(measured.length)
    const insufficient = (sampleSize: number): BestTimeMatrix => ({
        timeZone,
        status: 'insufficient',
        bucketHours,
        sampleSize,
        cells: [],
        bestSlots: [],
    })
    if (measured.length < minimumPublications) return insufficient(measured.length)

    const channelMedian = median(measured.map(publication => publication.engagement!))
    if (channelMedian <= 0) return insufficient(measured.length)

    const buckets = new Map<string, { weekday: number; hour: number; values: number[] }>()
    for (const publication of measured) {
        const slot = zonedWeekdayHour(publication.publishedAt, timeZone)
        const hour = Math.floor(slot.hour / bucketHours) * bucketHours
        const key = `${slot.weekday}:${hour}`
        const bucket = buckets.get(key) ?? { weekday: slot.weekday, hour, values: [] }
        bucket.values.push(publication.engagement!)
        buckets.set(key, bucket)
    }

    const cells: BestTimeMatrixCell[] = []
    for (const bucket of buckets.values()) {
        if (bucket.values.length < minimumSlotSample) continue
        cells.push({
            weekday: bucket.weekday,
            hour: bucket.hour,
            score: median(bucket.values) / channelMedian,
            sampleSize: bucket.values.length,
        })
    }
    cells.sort(
        (left, right) => left.weekday - right.weekday || left.hour - right.hour
    )
    if (cells.length === 0) return insufficient(measured.length)

    const bestSlots: BestTimeSlot[] = [...cells]
        .sort(
            (left, right) =>
                right.score - left.score ||
                right.sampleSize - left.sampleSize ||
                left.weekday - right.weekday ||
                left.hour - right.hour
        )
        .slice(0, options.bestSlotCount ?? 3)
        .map(cell => ({
            weekday: cell.weekday,
            hour: cell.hour,
            score: cell.score,
            sampleSize: cell.sampleSize,
        }))

    return {
        timeZone,
        status: 'ok',
        bucketHours,
        sampleSize: measured.length,
        cells,
        bestSlots,
    }
}

/**
 * The coarsest grid that still lets a cell reach the minimum sample often enough to be read.
 * It is a presentation choice made from the measured sample, and the read states it, so a
 * reader is never told "Tuesday 14:00" when the answer was a three-hour band.
 */
export function recommendedBestTimeBucketHours(
    measuredPublications: number
): BestTimeMatrixBucketHours {
    if (measuredPublications >= bestTimeMatrixFineGridSample) return 1
    if (measuredPublications >= bestTimeMatrixMediumGridSample) return 2
    return 3
}
