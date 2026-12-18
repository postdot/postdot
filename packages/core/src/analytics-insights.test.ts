import { describe, expect, test } from 'bun:test'

import {
    analyticsTopPublicationsMaximumLimit,
    rankAnalyticsPublications,
    recommendedBestTimeBucketHours,
    scoreBestTimeMatrix,
    strongestPublicationSignal,
    type AnalyticsTopPublicationCandidate,
} from './analytics-insights'
import type { BestTimePublication } from './best-time'

const hour = 60 * 60 * 1000
const day = 24 * hour
/** 2026-01-05 is a Monday; every constructed post lands inside the 180-day window. */
const mondayNoon = Date.UTC(2026, 0, 5, 12)
const now = mondayNoon + 7 * day

function candidate(
    publicationId: string,
    metrics: AnalyticsTopPublicationCandidate['metrics'],
    publishedAt = mondayNoon
): AnalyticsTopPublicationCandidate {
    return {
        publicationId,
        postId: `post-${publicationId}`,
        title: publicationId,
        channelId: 'channel-1',
        channelName: 'Field Notes',
        publishedAt,
        metrics,
    }
}

describe('rankAnalyticsPublications', () => {
    test('ranks by the shared signal group before magnitude', () => {
        const ranked = rankAnalyticsPublications([
            candidate('views-only', [{ metricName: 'impression_count', value: 9_000 }]),
            candidate('likes', [{ metricName: 'like_count', value: 12 }]),
            candidate('interactions', [{ metricName: 'total_interactions', value: 3 }]),
        ])
        expect(ranked.publications.map(entry => entry.publicationId)).toEqual([
            'interactions',
            'likes',
            'views-only',
        ])
        expect(ranked.publications[0]!.signal.label).toBe('interactions')
    })

    test('orders equal signals by value, then recency', () => {
        const ranked = rankAnalyticsPublications([
            candidate('older-lower', [{ metricName: 'like_count', value: 4 }], mondayNoon),
            candidate('newer-lower', [{ metricName: 'like_count', value: 4 }], mondayNoon + day),
            candidate('higher', [{ metricName: 'like_count', value: 9 }], mondayNoon),
        ])
        expect(ranked.publications.map(entry => entry.publicationId)).toEqual([
            'higher',
            'newer-lower',
            'older-lower',
        ])
    })

    test('counts unmeasured publications instead of ranking them as zero', () => {
        const ranked = rankAnalyticsPublications([
            candidate('measured', [{ metricName: 'like_count', value: 2 }]),
            candidate('nothing-measured', [{ metricName: 'like_count', value: null }]),
            candidate('no-metrics', []),
        ])
        expect(ranked.publications).toHaveLength(1)
        expect(ranked.measured).toBe(1)
        expect(ranked.unmeasured).toBe(2)
    })

    test('never returns more than the ceiling, whatever the caller asks for', () => {
        const many = Array.from({ length: 60 }, (_, index) =>
            candidate(`publication-${index}`, [{ metricName: 'like_count', value: index + 1 }])
        )
        expect(rankAnalyticsPublications(many, { limit: 500 }).publications).toHaveLength(
            analyticsTopPublicationsMaximumLimit
        )
        expect(rankAnalyticsPublications(many, { limit: -3 }).publications).toHaveLength(0)
    })

    test('names the metric the value came from', () => {
        const signal = strongestPublicationSignal([
            { metricName: 'favourites_count', value: 7 },
            { metricName: 'replies_count', value: 2 },
        ])
        expect(signal).toEqual({ label: 'likes', metricName: 'favourites_count', value: 7 })
    })
})

describe('scoreBestTimeMatrix', () => {
    /** `count` posts in one slot with a fixed engagement, so the median is the value. */
    function postsInSlot(weekdayOffset: number, hourOfDay: number, count: number, engagement: number) {
        const base = mondayNoon + weekdayOffset * day - 12 * hour + hourOfDay * hour
        return Array.from({ length: count }, () => ({
            publishedAt: base,
            engagement,
        })) satisfies BestTimePublication[]
    }

    test('keeps insufficient below the measured-post gate', () => {
        const matrix = scoreBestTimeMatrix(
            postsInSlot(0, 9, 5, 10),
            'UTC',
            now
        )
        expect(matrix.status).toBe('insufficient')
        expect(matrix.cells).toEqual([])
        expect(matrix.bestSlots).toEqual([])
        expect(matrix.sampleSize).toBe(5)
    })

    test('reports a score per cell with its own sample size', () => {
        const matrix = scoreBestTimeMatrix(
            [...postsInSlot(0, 9, 10, 40), ...postsInSlot(1, 9, 10, 10)],
            'UTC',
            now,
            { bucketHours: 3 }
        )
        expect(matrix.status).toBe('ok')
        expect(matrix.bucketHours).toBe(3)
        const monday = matrix.cells.find(cell => cell.weekday === 1 && cell.hour === 9)
        expect(monday?.sampleSize).toBe(10)
        // Monday's median 40 over the channel median 25 is 1.6.
        expect(monday?.score).toBeCloseTo(1.6, 5)
    })

    test('pools hours from the data and states the band', () => {
        const hourly = Array.from({ length: 120 }, (_, index) => ({
            publishedAt: mondayNoon + index * hour,
            engagement: index % 7,
        }))
        const matrix = scoreBestTimeMatrix(hourly, 'UTC', mondayNoon + 200 * hour)
        expect(matrix.bucketHours).toBe(1)
        expect(recommendedBestTimeBucketHours(119)).toBe(1)
        expect(recommendedBestTimeBucketHours(40)).toBe(2)
        expect(recommendedBestTimeBucketHours(21)).toBe(3)
    })

    test('omits slots under the minimum sample and still returns the rest', () => {
        const matrix = scoreBestTimeMatrix(
            [...postsInSlot(0, 9, 20, 30), ...postsInSlot(2, 15, 2, 99)],
            'UTC',
            now,
            { bucketHours: 1, minimumPublications: 20 }
        )
        expect(matrix.status).toBe('ok')
        expect(matrix.cells.some(cell => cell.weekday === 3 && cell.hour === 15)).toBe(false)
        expect(matrix.cells.some(cell => cell.weekday === 1 && cell.hour === 9)).toBe(true)
    })

    test('names the best slots from the same cells, best first', () => {
        const matrix = scoreBestTimeMatrix(
            [...postsInSlot(0, 9, 10, 10), ...postsInSlot(1, 18, 10, 30)],
            'UTC',
            now,
            { bucketHours: 1 }
        )
        expect(matrix.bestSlots[0]?.weekday).toBe(2)
        expect(matrix.bestSlots[0]?.hour).toBe(18)
        expect(matrix.bestSlots[0]!.score).toBeGreaterThan(1)
    })
})
