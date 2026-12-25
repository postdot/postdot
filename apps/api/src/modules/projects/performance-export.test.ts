import { describe, expect, it } from 'bun:test'

import type { PerformancePublication, PerformanceReading } from '@postdot/db'

import { parseCsvRecords } from './csv-parser'
import { performanceCsvDocument, performanceCsvHeaders } from './performance-export'

const at = Date.UTC(2026, 11, 25)
const reading = (more: Partial<PerformanceReading>): PerformanceReading => ({
    metricName: 'likeCount',
    value: 3,
    unit: 'count',
    aggregation: 'cumulative_snapshot',
    availability: 'measured',
    freshness: 'fresh',
    observedAt: null,
    fetchedAt: at,
    ...more,
})
const publication = (more: Partial<PerformancePublication> = {}): PerformancePublication => ({
    publicationId: 'publication',
    postId: 'post',
    title: 'Tides',
    channelId: 'channel',
    channelName: 'Field Notes',
    provider: 'bluesky',
    publishedAt: at,
    externalId: null,
    externalUrl: null,
    readings: [],
    ...more,
})
const rowsOf = (publications: readonly PerformancePublication[]) => {
    const document = performanceCsvDocument(publications, {
        exportedAt: at,
        projectId: 'project',
        tagIds: ['news', 'sea'],
        from: at,
    })
    const [headers, ...rows] = parseCsvRecords(document)
    expect(headers).toEqual([...performanceCsvHeaders])
    return rows.map(row =>
        Object.fromEntries(performanceCsvHeaders.map((name, index) => [name, row[index]]))
    )
}

describe('performance CSV export', () => {
    it('says which numbers were never collected instead of leaving them out', () => {
        const rows = rowsOf([publication({ readings: [reading({})] })])
        expect(rows.map(row => [row['metric_name'], row['value'], row['availability']])).toEqual([
            ['likeCount', '3', 'measured'],
            ['replyCount', '', 'not_collected'],
            ['repostCount', '', 'not_collected'],
            ['quoteCount', '', 'not_collected'],
            ['bookmarkCount', '', 'not_collected'],
        ])
        expect(rows[0]).toMatchObject({
            selected_tag_ids: 'news;sea',
            window_from: '2026-12-25T00:00:00.000Z',
            window_to: '',
        })
    })

    it('never turns a number the network withheld into a zero', () => {
        const [row] = rowsOf([
            publication({ readings: [reading({ value: null, availability: 'not_reported' })] }),
        ])
        expect(row).toMatchObject({ value: '', availability: 'not_reported' })
    })

    it('keeps numbers as numbers and titles as text', () => {
        const [row] = rowsOf([publication({ title: '=1+1', readings: [reading({ value: -2 })] })])
        expect(row).toMatchObject({ value: '-2', post_title: "'=1+1" })
    })

    it('leaves out channels no network gives numbers for', () => {
        expect(
            rowsOf([publication({ provider: null }), publication({ provider: 'slack' })])
        ).toEqual([])
    })
})
