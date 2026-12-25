import type { PerformancePublication } from '@postdot/db'

import { publicationMetricNames } from '../../providers/analytics-metrics'
import { serializeCsvDocument } from './csv-export'

/** The columns of the performance export, in their stable order. */
export const performanceCsvHeaders = [
    'exported_at',
    'project_id',
    'selected_tag_ids',
    'selected_channel_id',
    'window_from',
    'window_to',
    'post_id',
    'post_title',
    'publication_id',
    'channel_id',
    'channel_name',
    'provider',
    'published_at',
    'external_id',
    'external_url',
    'metric_name',
    'value',
    'unit',
    'aggregation',
    'availability',
    'freshness',
    'observed_at',
    'fetched_at',
] as const

export interface PerformanceCsvContext {
    readonly exportedAt: number
    readonly projectId: string
    readonly tagIds: readonly string[]
    readonly channelId?: string | undefined
    readonly from?: number | undefined
    readonly to?: number | undefined
}

const isoDate = (time: number | null | undefined) =>
    time === null || time === undefined ? '' : new Date(time).toISOString()

/**
 * One row for each number of each published destination. Nothing is added up, and a number
 * nobody collected has a row that says so. The selection is written in every row: a narrowed
 * file never reads as the whole project.
 */
export function performanceCsvDocument(
    publications: readonly PerformancePublication[],
    context: PerformanceCsvContext
): string {
    const selection = [
        isoDate(context.exportedAt),
        context.projectId,
        context.tagIds.join(';'),
        context.channelId ?? '',
        isoDate(context.from),
        isoDate(context.to),
    ]
    const rows = publications.flatMap(publication => {
        const { provider } = publication
        const expected = provider === null ? undefined : publicationMetricNames[provider]
        // A network that reports nothing has no numbers to miss.
        if (provider === null || expected === undefined) return []
        const readings = new Map(publication.readings.map(one => [one.metricName, one]))
        return expected.map(metricName => {
            const reading = readings.get(metricName)
            return [
                ...selection,
                publication.postId,
                publication.title ?? '',
                publication.publicationId,
                publication.channelId,
                publication.channelName,
                provider,
                isoDate(publication.publishedAt),
                publication.externalId ?? '',
                publication.externalUrl ?? '',
                metricName,
                reading?.availability === 'measured' && reading.value !== null ? reading.value : '',
                reading?.unit ?? '',
                reading?.aggregation ?? '',
                reading?.availability ?? 'not_collected',
                reading?.freshness ?? '',
                isoDate(reading?.observedAt),
                isoDate(reading?.fetchedAt),
            ]
        })
    })
    return serializeCsvDocument(performanceCsvHeaders, rows)
}
