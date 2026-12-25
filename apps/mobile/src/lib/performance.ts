// cspell:ignore أيام آخر ديسمبر فاشل فاشلان فاشلات فاشلة فاشلتان مؤكد مؤكدان مؤكدات مجدولة مجدولتان مجدولات منشور منشورات منشوران يوم يومان يومًا
import type { ProjectAnalytics } from './api'
import { getZonedDateTimeParts } from './date-time'
import { formatLocaleNumber, localeTag, numberingSystemForLocale } from './dates'
import type { MobileLocale } from './i18n'
import { agreedArabicLabel } from './plural'
import { studioKey } from './studio-messages'

/**
 * Pure shaping of the project analytics projection for the phone glance:
 * the daily series, the headline counters and the per-channel rows. This
 * ports Studio's `delivery-analytics.ts` rules so both clients read the
 * same numbers the same way; the server projection itself is unchanged.
 */

export interface DeliveryDay {
    readonly date: string
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
}

export interface DeliveryCounters {
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
    readonly retries: number
}

export interface DeliveryDestination {
    readonly channelId: string | null
    readonly name: string | null
    readonly provider: string | null
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
}

function civilDate(timestamp: number, timeZone: string): number {
    const { year, month, day } = getZonedDateTimeParts(timestamp, timeZone)
    return Date.UTC(year, month - 1, day)
}

/** Fill calendar dates, not 24-hour steps in the project's timezone. */
export function deliveryDays(
    report: Pick<ProjectAnalytics, 'range' | 'projectTimeZone'> & {
        readonly historical: {
            readonly buckets: readonly {
                readonly bucketDate: string
                readonly metrics: Pick<
                    ProjectAnalytics['historical']['buckets'][number]['metrics'],
                    'publicationsPublished' | 'publicationsFailed' | 'publicationsAmbiguous'
                >
            }[]
        }
    }
): DeliveryDay[] {
    const buckets = new Map(
        report.historical.buckets.map(bucket => [bucket.bucketDate, bucket.metrics])
    )
    const end = civilDate(Math.max(report.range.from, report.range.to - 1), report.projectTimeZone)
    const result: DeliveryDay[] = []
    for (
        let at = civilDate(report.range.from, report.projectTimeZone);
        at <= end;
        at += 86_400_000
    ) {
        const date = new Date(at).toISOString().slice(0, 10)
        const metrics = buckets.get(date)
        result.push({
            date,
            published: metrics?.publicationsPublished ?? 0,
            failed: metrics?.publicationsFailed ?? 0,
            ambiguous: metrics?.publicationsAmbiguous ?? 0,
        })
    }
    return result
}

export function deliveryCounters(report: ProjectAnalytics): DeliveryCounters {
    return {
        published: report.historical.publications.published,
        failed: report.historical.publications.failed,
        ambiguous: report.historical.publications.ambiguous,
        retries: report.historical.retries.scheduled,
    }
}

/** Nothing at all happened in the period: the glance shows its empty state. */
export function isEmptyDeliveryReport(counters: DeliveryCounters): boolean {
    return (
        counters.published === 0 &&
        counters.failed === 0 &&
        counters.ambiguous === 0 &&
        counters.retries === 0
    )
}

/**
 * Whether recorded events could not be interpreted: facts from an unknown
 * event version, with unreadable metadata, or missing the fields the
 * aggregation needs. Unsupported facts are excluded on purpose: they are
 * recorded actions the projection deliberately does not count (editor
 * saves and the like), present in every active project, so Studio's broader
 * `skippedFactCount` test would flag almost any real workspace.
 */
export function deliveryCoverageIncomplete(coverage: {
    readonly dataQuality: Pick<
        ProjectAnalytics['coverage']['dataQuality'],
        | 'unknownEventVersions'
        | 'invalidMetadata'
        | 'missingLifecycleState'
        | 'missingAttemptMetadata'
    >
}): boolean {
    const quality = coverage.dataQuality
    return (
        quality.unknownEventVersions > 0 ||
        quality.invalidMetadata > 0 ||
        quality.missingLifecycleState > 0 ||
        quality.missingAttemptMetadata > 0
    )
}

/** "Last 30 days", with the Arabic day count agreeing by CLDR category. */
export function deliveryPeriodLabel(locale: MobileLocale, days: number, template: string): string {
    if (locale === 'ar') {
        const digits = formatLocaleNumber(locale, days)
        const dayWord = agreedArabicLabel(days, {
            zero: 'أيام',
            one: 'يوم',
            two: 'يومان',
            few: 'أيام',
            many: 'يومًا',
            other: 'يومًا',
        })
        return `آخر ${digits} ${dayWord}`
    }
    return template.replace('{days}', formatLocaleNumber(locale, days))
}

/**
 * One day's caption. Arabic counts agree with their outcome words by CLDR
 * category (Studio #514); other locales fill the catalog template.
 */
export function deliveryDayLabel(
    locale: MobileLocale,
    template: string,
    date: string,
    published: number,
    failed: number,
    ambiguous: number
): string {
    const day = new Intl.DateTimeFormat(localeTag(locale), {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
        numberingSystem: numberingSystemForLocale(locale),
    }).format(new Date(`${date}T12:00:00Z`))
    if (locale === 'ar') {
        const forms = {
            published: {
                zero: 'منشور',
                one: 'منشور',
                two: 'منشوران',
                few: 'منشورات',
                many: 'منشور',
                other: 'منشور',
            },
            failed: {
                zero: 'فاشل',
                one: 'فاشل',
                two: 'فاشلان',
                few: 'فاشلات',
                many: 'فاشل',
                other: 'فاشل',
            },
            ambiguous: {
                zero: 'غير مؤكد',
                one: 'غير مؤكد',
                two: 'غير مؤكدان',
                few: 'غير مؤكدات',
                many: 'غير مؤكد',
                other: 'غير مؤكد',
            },
        } as const
        return (
            `${day}: ${formatLocaleNumber(locale, published)} ${agreedArabicLabel(published, forms.published)}، ` +
            `${formatLocaleNumber(locale, failed)} ${agreedArabicLabel(failed, forms.failed)}، ` +
            `${formatLocaleNumber(locale, ambiguous)} ${agreedArabicLabel(ambiguous, forms.ambiguous)}`
        )
    }
    return template
        .replace('{date}', day)
        .replace('{published}', formatLocaleNumber(locale, published))
        .replace('{failed}', formatLocaleNumber(locale, failed))
        .replace('{ambiguous}', formatLocaleNumber(locale, ambiguous))
}

/**
 * Per-channel rows, merged across the three outcome dimensions and sorted
 * busiest first: the busiest channels lead the glance, as in Studio.
 */
export function deliveryDestinations(report: {
    readonly historical: {
        readonly publications: {
            readonly byDimension: Pick<
                ProjectAnalytics['historical']['publications']['byDimension'],
                'published' | 'failed' | 'ambiguous'
            >
        }
    }
}): DeliveryDestination[] {
    const rows = new Map<string, DeliveryDestination>()
    for (const metric of ['published', 'failed', 'ambiguous'] as const) {
        for (const dimension of report.historical.publications.byDimension[metric]) {
            const key = dimension.channelId ?? `unknown:${dimension.provider}`
            const row = rows.get(key) ?? {
                channelId: dimension.channelId,
                name: dimension.channelName,
                provider: dimension.provider,
                published: 0,
                failed: 0,
                ambiguous: 0,
            }
            rows.set(key, { ...row, [metric]: row[metric] + dimension.count })
        }
    }
    return [...rows.values()].sort(
        (a, b) => b.published - a.published || (a.name ?? '').localeCompare(b.name ?? '')
    )
}

/** The previous period of the same length, for a later comparison read. */
export function previousDeliveryRange(range: ProjectAnalytics['range']): {
    readonly from: number
    readonly to: number
} {
    return { from: Math.max(0, range.from - (range.to - range.from)), to: range.from }
}

export interface InteractionWeek {
    readonly start: string
    readonly interactions: number
}

/**
 * Interactions per civil week, from the readings the server already bucketed by civil day.
 *
 * Weekly, not daily: engagement is a snapshot of the last collection, so a daily series is
 * mostly its own sampling noise while a week survives one refresh. The week starts on Monday
 * in the same civil days the readings carry, so a reading never crosses a zone boundary
 * twice. Weeks without a reading are absent rather than zero.
 */
export function interactionWeeks(engagement: {
    readonly readings: readonly { readonly day: string; readonly interactions: number }[]
}): InteractionWeek[] {
    const weeks = new Map<string, number>()
    for (const reading of engagement.readings) {
        const [year, month, day] = reading.day.split('-').map(Number)
        const civil = Date.UTC(year!, month! - 1, day!)
        const weekday = new Date(civil).getUTCDay()
        const start = new Date(civil - ((weekday + 6) % 7) * 86_400_000)
        const key = start.toISOString().slice(0, 10)
        weeks.set(key, (weeks.get(key) ?? 0) + reading.interactions)
    }
    return [...weeks.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([start, interactions]) => ({ start, interactions }))
}

/** Nothing was measured in the period, so the glance says so instead of drawing a zero. */
export function engagementIsUnmeasured(engagement: {
    readonly measuredPublications: number
}): boolean {
    return engagement.measuredPublications === 0
}

/** The word for the signal a post was ranked by, in the reader's language. */
const signalKeys = {
    interactions: studioKey('performance_interactions'),
    likes: studioKey('performance_likes'),
    comments: studioKey('performance_comments'),
    shares: studioKey('performance_shares'),
    saved: studioKey('performance_saved'),
    clicks: studioKey('performance_clicks'),
    views: studioKey('performance_views'),
} as const

export const signalKey = (label: keyof typeof signalKeys) => signalKeys[label]

/** A change against the previous period, with its direction in a sign and not only a color. */
export function formatChange(locale: MobileLocale, change: number): string {
    const percent = new Intl.NumberFormat(localeTag(locale), {
        style: 'percent',
        maximumFractionDigits: 0,
        numberingSystem: numberingSystemForLocale(locale),
    }).format(Math.abs(change))
    return `${change > 0 ? '↑' : change < 0 ? '↓' : ''} ${percent}`.trim()
}

export function hourLabel(locale: MobileLocale, hour: number): string {
    return new Intl.DateTimeFormat(localeTag(locale), {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: 'UTC',
        numberingSystem: numberingSystemForLocale(locale),
    }).format(new Date(Date.UTC(2024, 0, 1, hour)))
}

export interface ChannelResult {
    readonly key: string
    readonly name: string
    readonly published: number
    /** Failed or never confirmed. */
    readonly troubled: number
    /** What came back, or null when nobody measured a post of this channel in the period. */
    readonly interactions: number | null
}

/** One project in a period, as the server rolls a workspace up. */
export interface WorkspaceProjectResult {
    readonly projectId: string
    readonly projectName: string
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
    readonly interactions: number
    readonly measuredPublications: number
}

/** The projects that did something in the period, the busiest first. */
export function projectResults(projects: readonly WorkspaceProjectResult[]): ChannelResult[] {
    return projects
        .map(project => ({
            key: project.projectId,
            name: project.projectName,
            published: project.published,
            troubled: project.failed + project.ambiguous,
            interactions: project.measuredPublications === 0 ? null : project.interactions,
        }))
        .filter(({ published, troubled }) => published + troubled > 0)
        .sort((one, two) => two.published - one.published || one.name.localeCompare(two.name))
}

export function channelResults(
    destinations: readonly DeliveryDestination[],
    engagement: {
        readonly channels: readonly {
            readonly channelId: string
            readonly interactions: number | null
            readonly measuredPublications: number
        }[]
    } | null
): ChannelResult[] {
    const measured = new Map(
        (engagement?.channels ?? [])
            .filter(({ measuredPublications }) => measuredPublications > 0)
            .map(({ channelId, interactions }) => [channelId, interactions])
    )
    return destinations.map((destination, index) => ({
        key: destination.channelId ?? `${destination.provider ?? 'unknown'}-${index}`,
        name: destination.name ?? destination.provider ?? '',
        published: destination.published,
        troubled: destination.failed + destination.ambiguous,
        interactions: measured.get(destination.channelId ?? '') ?? null,
    }))
}
