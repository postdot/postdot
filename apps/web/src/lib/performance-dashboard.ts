import type { ProjectAnalytics } from './api'
import {
    deliveryCoverageIncomplete,
    deliveryDays,
    previousDeliveryRange,
} from './delivery-analytics'
import {
    performancePeriod,
    performancePeriods,
    performancePeriodSearch,
    type PerformancePeriod,
} from './publication-performance-search'

/**
 * The arithmetic behind the Performance dashboard, kept out of the components so a wrong
 * number is a failing test rather than a rendering someone has to eyeball.
 *
 * Two rules run through every function here:
 *
 * - A number that was never measured is `null`, never zero. The components render a dash
 *   and a reason, so "we did not look" cannot pass for "nothing happened".
 * - Weeks are the civil weeks the period touches, clipped to the days it covers, and every
 *   weekly panel uses the same set, so two charts on one page never cover different spans
 *   and no covered day falls outside the weekly panels.
 */

export { performancePeriod, performancePeriodSearch, performancePeriods, type PerformancePeriod }

const dayMs = 86_400_000

export interface CivilDay {
    readonly date: string
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
}

/** Every civil day of the period, in order, with the delivery facts each one recorded. */
export function periodDays(
    report: Pick<ProjectAnalytics, 'range' | 'projectTimeZone'> & {
        readonly historical: { readonly buckets: ProjectAnalytics['historical']['buckets'] }
    }
): CivilDay[] {
    return deliveryDays(report)
}

export function periodRangeFor(report: Pick<ProjectAnalytics, 'range'>): {
    from: number
    to: number
} {
    return report.range
}

export function previousRange(report: Pick<ProjectAnalytics, 'range'>): {
    from: number
    to: number
} {
    return previousDeliveryRange(report.range)
}

export function comparisonIsHonest(
    report: Pick<ProjectAnalytics, 'coverage'>,
    previous: Pick<ProjectAnalytics, 'coverage'>
): boolean {
    return (
        !deliveryCoverageIncomplete(report.coverage) &&
        !deliveryCoverageIncomplete(previous.coverage)
    )
}

/** `YYYY-MM-DD` shifted by whole civil days, without a timezone: a calendar operation. */
export function shiftDayKey(date: string, days: number): string {
    const [year, month, day] = date.split('-').map(Number)
    const at = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days))
    return at.toISOString().slice(0, 10)
}

/** The Monday that opens the civil week a day belongs to. */
export function weekStartKey(date: string): string {
    const [year, month, day] = date.split('-').map(Number)
    const at = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1))
    const offset = (at.getUTCDay() + 6) % 7
    return shiftDayKey(date, -offset)
}

export interface CompleteWeek {
    /** The Monday opening the week. Weekly grouping keys on it in every consumer. */
    readonly start: string
    /** The week's last covered day: its Sunday, clipped to the period's last day. */
    readonly end: string
    /**
     * The week's first covered day: the period's first day for a week that opened before
     * the period, otherwise its Monday. Weeks built by hand may omit it; spans then fall
     * back to `start`.
     */
    readonly coveredFrom?: string
}

/**
 * The weeks the period touches, Monday to Sunday, clipped to the days the period covers.
 *
 * A 30-day window rarely begins on a Monday. The week it opens in is kept even though it
 * sums fewer than seven days, clipped at the period's first day: dropping it would make
 * the weekly panels lose covered publications and readings that the period totals still
 * count, so the page would disagree with itself. The week holding the last day is kept
 * for the same reason, even before it has ended.
 */
export function completeWeeks(days: readonly Pick<CivilDay, 'date'>[]): CompleteWeek[] {
    const first = days[0]?.date
    const last = days[days.length - 1]?.date
    if (first === undefined || last === undefined) return []
    const weeks: CompleteWeek[] = []
    for (let start = weekStartKey(first); ; start = shiftDayKey(start, 7)) {
        const end = shiftDayKey(start, 6)
        if (start > last) break
        weeks.push({
            start,
            end: end > last ? last : end,
            coveredFrom: start < first ? first : start,
        })
    }
    return weeks
}

export interface EngagementReading {
    readonly day: string
    readonly channelId: string
    readonly interactions: number
}

export interface WeeklyEngagement {
    readonly start: string
    /** The week's last covered day: its Sunday, clipped to the period's last day. */
    readonly end: string
    /** The week's first covered day, when the week was built by `completeWeeks`. */
    readonly coveredFrom?: string
    /**
     * Interactions summed over the week's readings, or `null` when the week holds no
     * reading at all. A measured zero (readings that sum to zero) stays `0`: "nothing was
     * measured" and "measured, and nothing came back" are different facts.
     */
    readonly total: number | null
    readonly perChannel: ReadonlyMap<string, number>
}

/**
 * The covered span of the weeks a panel actually draws: the first drawn week's covered
 * start through its last drawn week's covered end. Naming a range by two week starts
 * collapses to one date repeated when a period holds a single drawn week, and naming it
 * by Mondays would claim days before a partial first week.
 */
export function drawnWeekSpan(
    weeks: readonly WeeklyEngagement[]
): { readonly from: string; readonly to: string; readonly count: number } | null {
    const first = weeks[0]
    const last = weeks[weeks.length - 1]
    if (first === undefined || last === undefined) return null
    return { from: first.coveredFrom ?? first.start, to: last.end, count: weeks.length }
}

/** Interaction volume per week, summing the readings a week holds. */
export function weeklyEngagement(
    readings: readonly EngagementReading[],
    weeks: readonly CompleteWeek[]
): WeeklyEngagement[] {
    const byWeek = new Map<string, Map<string, number>>()
    for (const reading of readings) {
        const start = weekStartKey(reading.day)
        const channels = byWeek.get(start) ?? new Map<string, number>()
        channels.set(
            reading.channelId,
            (channels.get(reading.channelId) ?? 0) + reading.interactions
        )
        byWeek.set(start, channels)
    }
    return weeks.map(week => {
        const channels = byWeek.get(week.start)
        if (channels === undefined) {
            return {
                start: week.start,
                end: week.end,
                coveredFrom: week.coveredFrom,
                total: null,
                perChannel: new Map<string, number>(),
            }
        }
        let total = 0
        for (const value of channels.values()) total += value
        return {
            start: week.start,
            end: week.end,
            coveredFrom: week.coveredFrom,
            total,
            perChannel: channels,
        }
    })
}

export interface WeeklyCadence {
    readonly start: string
    readonly published: number
    readonly medianInteractions: number | null
    readonly sample: number
}

function median(values: readonly number[]): number {
    const sorted = [...values].sort((left, right) => left - right)
    const middle = Math.floor(sorted.length / 2)
    if (sorted.length === 0) return 0
    return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!
}

/**
 * Publications per week beside the median result of those publications.
 *
 * The median needs at least three readings in the week; a quiet week with one post would
 * otherwise draw a spike that means nothing. The count of publications is a delivery fact
 * and is always drawn, so the two strips answer different questions honestly.
 */
export function weeklyCadence(
    days: readonly CivilDay[],
    readings: readonly EngagementReading[],
    weeks: readonly CompleteWeek[]
): WeeklyCadence[] {
    const publishedByWeek = new Map<string, number>()
    for (const day of days) {
        const start = weekStartKey(day.date)
        publishedByWeek.set(start, (publishedByWeek.get(start) ?? 0) + day.published)
    }
    const valuesByWeek = new Map<string, number[]>()
    for (const reading of readings) {
        const start = weekStartKey(reading.day)
        const values = valuesByWeek.get(start) ?? []
        values.push(reading.interactions)
        valuesByWeek.set(start, values)
    }
    return weeks.map(week => {
        const values = valuesByWeek.get(week.start) ?? []
        return {
            start: week.start,
            published: publishedByWeek.get(week.start) ?? 0,
            medianInteractions: values.length >= 3 ? median(values) : null,
            sample: values.length,
        }
    })
}

export interface ProviderMetricRoles {
    readonly publication: ReadonlySet<string>
    readonly account: ReadonlySet<string>
}

export type ProviderCatalog = ReadonlyMap<string, ProviderMetricRoles>

/** The roles each provider reports, keyed by provider id, from the catalog the API serves. */
export function providerCatalog(
    providers: readonly {
        readonly provider: string
        readonly publicationMetrics: readonly { readonly role: string }[]
        readonly accountMetrics: readonly { readonly role: string }[]
    }[]
): ProviderCatalog {
    const catalog = new Map<string, ProviderMetricRoles>()
    for (const entry of providers) {
        catalog.set(entry.provider, {
            publication: new Set(entry.publicationMetrics.map(metric => metric.role)),
            account: new Set(entry.accountMetrics.map(metric => metric.role)),
        })
    }
    return catalog
}

const engagementRoles = new Set(['interactions', 'likes', 'comments', 'shares', 'saves', 'clicks'])

export interface ChannelPerformanceInput {
    readonly channelId: string
    readonly channelName: string
    /** The provider the channel's observations come from, or null for a manual channel. */
    readonly provider: string | null
    readonly catalog: ProviderCatalog
    readonly delivery: {
        readonly published: number
        readonly failed: number
        readonly ambiguous: number
    }
    readonly engagement: {
        readonly interactions: number
        readonly measuredPublications: number
        readonly reach: number | null
        readonly followers: number | null
        readonly lastCollectedAt: number | null
    } | null
}

export interface ChannelPerformance {
    readonly channelId: string
    readonly channelName: string
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
    /** `null` when the platform cannot report engagement, `0` when it can and nothing came back. */
    readonly interactions: number | null
    readonly reach: number | null
    readonly followers: number | null
    readonly lastCollectedAt: number | null
    readonly reportsEngagement: boolean
}

/**
 * One row per channel. A platform that cannot report engagement reads `null`, which the
 * table states in words: the reader has to know "this platform cannot" apart from
 * "nobody refreshed it" and from a measured zero. A capable platform with no measured
 * publication in the period is uncollected (`null`), never an invented zero; only a
 * channel with measured publications may read `0`.
 */
export function channelPerformance(input: ChannelPerformanceInput): ChannelPerformance {
    const roles = input.provider === null ? undefined : input.catalog.get(input.provider)
    const reportsEngagement =
        roles !== undefined && [...roles.publication].some(role => engagementRoles.has(role))
    const engagement = input.engagement
    return {
        channelId: input.channelId,
        channelName: input.channelName,
        published: input.delivery.published,
        failed: input.delivery.failed,
        ambiguous: input.delivery.ambiguous,
        interactions:
            reportsEngagement && engagement !== null && engagement.measuredPublications > 0
                ? engagement.interactions
                : null,
        reach: reportsEngagement ? (input.engagement?.reach ?? null) : null,
        followers:
            roles?.account.has('followers') === true ? (input.engagement?.followers ?? null) : null,
        lastCollectedAt: input.engagement?.lastCollectedAt ?? null,
        reportsEngagement,
    }
}

/** Delivery counts per channel, from the day buckets of the projection. */
export function channelDelivery(
    report: Pick<ProjectAnalytics, 'projectTimeZone'> & {
        readonly historical: { readonly buckets: ProjectAnalytics['historical']['buckets'] }
    }
): Map<string, { published: number; failed: number; ambiguous: number }> {
    const totals = new Map<string, { published: number; failed: number; ambiguous: number }>()
    for (const bucket of report.historical.buckets) {
        for (const dimension of bucket.dimensions) {
            if (dimension.channelId === null || dimension.channelId === undefined) continue
            const current = totals.get(dimension.channelId) ?? {
                published: 0,
                failed: 0,
                ambiguous: 0,
            }
            current.published += dimension.metrics.publicationsPublished
            current.failed += dimension.metrics.publicationsFailed
            current.ambiguous += dimension.metrics.publicationsAmbiguous
            totals.set(dimension.channelId, current)
        }
    }
    return totals
}

export interface KpiComparison {
    readonly current: number
    readonly previous: number
    readonly comparable: boolean
}

/** A relative change, or `null` when there is nothing honest to compare against. */
export function delta({ current, previous, comparable }: KpiComparison): number | null {
    if (!comparable) return null
    if (previous <= 0) return null
    return (current - previous) / previous
}

export interface PerformanceSummary {
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
    readonly interactions: number | null
    readonly reach: number | null
    readonly reachChannels: number
    readonly reportingChannels: number
    readonly measuredPublications: number
}

export function summaryOf(
    days: readonly CivilDay[],
    engagement: {
        readonly interactionTotal: number
        readonly reachTotal: number | null
        readonly reachChannels: number
        readonly measuredPublications: number
    } | null,
    reportingChannels: number
): PerformanceSummary {
    let published = 0
    let failed = 0
    let ambiguous = 0
    for (const day of days) {
        published += day.published
        failed += day.failed
        ambiguous += day.ambiguous
    }
    const measured = engagement !== null && engagement.measuredPublications > 0
    return {
        published,
        failed,
        ambiguous,
        interactions: measured ? engagement.interactionTotal : null,
        reach: engagement?.reachTotal ?? null,
        reachChannels: engagement?.reachChannels ?? 0,
        reportingChannels,
        measuredPublications: engagement?.measuredPublications ?? 0,
    }
}

/**
 * The comparison stands only when the earlier window holds readings collected *inside* it.
 * A window of snapshots taken today about last month is a different measurement, not a
 * smaller one, so that case reads "no earlier data" instead of an invented percentage.
 */
export function engagementComparisonIsHonest(
    previous: { readonly lastCollectedAt: number | null },
    previousWindow: { readonly from: number; readonly to: number }
): boolean {
    if (previous.lastCollectedAt === null) return false
    return previous.lastCollectedAt <= previousWindow.to
}

/**
 * Whether the Performance toolbars have anything to act on (ADR-103 §2: filters and view
 * controls appear only when there is something to filter).
 *
 * `hasPublishedHistory` answers for the whole record, never for the current period or
 * filter, and stays `null` while that answer is unknown: an unknown history keeps the
 * toolbars, so a slow read never hides a control on a guess. An active filter also keeps
 * them, because a filter that narrowed the page to zero must stay clearable. Only a
 * confirmed empty record with nothing active hides the whole row.
 */
export function performanceToolbarVisible(input: {
    readonly hasPublishedHistory: boolean | null
    readonly hasActiveFilter: boolean
}): boolean {
    return input.hasPublishedHistory !== false || input.hasActiveFilter
}

export interface HeatCell {
    readonly weekday: number
    readonly hour: number
    readonly score: number | null
    readonly sample: number
    readonly bucket: string
}

export interface HeatGrid {
    readonly columns: readonly number[]
    readonly cells: readonly HeatCell[]
}

const heatBuckets = ['b1', 'b2', 'b3', 'b4', 'b5'] as const
export const heatBucketIds = [...heatBuckets, 'none'] as const

export function heatBucket(score: number | null): string {
    if (score === null) return 'none'
    if (score < 0.8) return 'b1'
    if (score < 1) return 'b2'
    if (score < 1.2) return 'b3'
    if (score < 1.5) return 'b4'
    return 'b5'
}

/**
 * The matrix as a grid. Unscored cells are kept so the surface reads "we do not know" in
 * place of a weekday and hour, never as an average.
 */
export function heatGrid(
    matrix: {
        readonly bucketHours: number
        readonly cells: readonly {
            readonly weekday: number
            readonly hour: number
            readonly score: number
            readonly sampleSize: number
        }[]
    } | null
): HeatGrid {
    if (matrix === null) return { columns: [], cells: [] }
    const columns: number[] = []
    for (let hour = 0; hour < 24; hour += matrix.bucketHours) columns.push(hour)
    const scored = new Map(
        matrix.cells.map(cell => [`${cell.weekday}:${cell.hour}`, cell] as const)
    )
    const cells: HeatCell[] = []
    for (let weekday = 0; weekday < 7; weekday += 1) {
        for (const hour of columns) {
            const cell = scored.get(`${weekday}:${hour}`)
            cells.push({
                weekday,
                hour,
                score: cell?.score ?? null,
                sample: cell?.sampleSize ?? 0,
                bucket: heatBucket(cell?.score ?? null),
            })
        }
    }
    return { columns, cells }
}

/**
 * A label cut to the space a bar chart reserves for it. The full name stays available on the
 * shared readout and in the table, so a long handle is shortened rather than clipped
 * mid-glyph by the plot edge.
 */
export function fitLabel(label: string, maximumCharacters: number): string {
    if (maximumCharacters <= 1) return '…'
    if (label.length <= maximumCharacters) return label
    return `${label.slice(0, maximumCharacters - 1).trimEnd()}…`
}

/** How many characters of a channel name a plot of this width can carry. */
export function labelCharactersFor(width: number): number {
    // 11 px interface text measures near 6.2 px per character; the plot keeps 30 % of its
    // width for names, bounded so a wide panel does not grow a paragraph column.
    return Math.max(8, Math.min(22, Math.floor((width * 0.3) / 6.2)))
}

const seriesTokens = [
    'var(--chart-series-1)',
    'var(--chart-series-2)',
    'var(--chart-series-3)',
    'var(--chart-series-4)',
    'var(--chart-series-5)',
    'var(--chart-series-6)',
] as const

/**
 * A stable colour per channel: sorted ids, so a channel keeps its colour across panels,
 * periods and the workspace view. A seventh channel takes the neutral token and relies on
 * its direct label instead of an invented hue.
 */
export function seriesColors(channelIds: readonly string[]): Map<string, string> {
    const colors = new Map<string, string>()
    const sorted = [...new Set(channelIds)].sort()
    sorted.forEach((id, index) => {
        colors.set(id, seriesTokens[Math.min(index, seriesTokens.length - 1)]!)
    })
    return colors
}

/** Percent change for display; the caller adds the sign and the arrow. */
export function deltaLabel(value: number): string {
    return new Intl.NumberFormat(undefined, {
        style: 'percent',
        maximumFractionDigits: 0,
    }).format(Math.abs(value))
}

export function dayKeyAt(timestamp: number, timeZone: string): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date(timestamp))
}

export function rangeDayKeys(from: number, to: number, timeZone: string): string[] {
    const first = dayKeyAt(from, timeZone)
    const last = dayKeyAt(Math.max(from, to - 1), timeZone)
    const keys: string[] = []
    for (let day = first; day <= last; day = shiftDayKey(day, 1)) keys.push(day)
    return keys
}

/**
 * A civil day or week start written the way the locale writes a date. Reading the key at
 * noon UTC keeps the calendar date stable for every zone the app supports.
 */
export function civilDayLabel(date: string, locale: string): string {
    return new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
    }).format(new Date(`${date}T12:00:00Z`))
}

/** Monday first, in the reader's own language, read in UTC so the zone cannot shift a name back a day. */
export function weekdayNames(locale: string): string[] {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
    // 2024-01-01 was a Monday; seven days from there name the week in order.
    return Array.from({ length: 7 }, (_, index) =>
        formatter.format(new Date(Date.UTC(2024, 0, 1 + index)))
    )
}

export function weekLabelKey(date: string): number {
    return new Date(`${date}T12:00:00Z`).getTime()
}

export function dayCount(days: PerformancePeriod): number {
    return days
}

export { dayMs }
