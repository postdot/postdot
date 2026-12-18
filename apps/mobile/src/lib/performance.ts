import type { ProjectAnalytics } from './api'
import { getZonedDateTimeParts } from './date-time'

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

export function deliveryCoverageIncomplete(coverage: {
    readonly skippedFactCount: number
    readonly dataQuality: Pick<ProjectAnalytics['coverage']['dataQuality'], 'invalidMetadata'>
}): boolean {
    return coverage.skippedFactCount > 0 || coverage.dataQuality.invalidMetadata > 0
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
