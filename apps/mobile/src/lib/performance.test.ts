import { describe, expect, it } from 'bun:test'

import type { ProjectAnalytics } from './api'
import {
    deliveryCounters,
    deliveryCoverageIncomplete,
    deliveryDays,
    deliveryDestinations,
    isEmptyDeliveryReport,
    previousDeliveryRange,
} from './performance'

type BucketMetrics = ProjectAnalytics['historical']['buckets'][number]['metrics']

function metrics(overrides: Partial<BucketMetrics> = {}): BucketMetrics {
    return {
        publicationsCreated: 0,
        publicationsPublished: 0,
        publicationsFailed: 0,
        publicationsAmbiguous: 0,
        publicationLifecycleTransitions: 0,
        executionClaimed: 0,
        executionAttempts: 0,
        executionSucceeded: 0,
        executionFailed: 0,
        executionRetryable: 0,
        executionAmbiguous: 0,
        executionClaimRecoveries: 0,
        executionAmbiguityRecoveries: 0,
        executionCancelled: 0,
        ...overrides,
    }
}

function report(
    overrides: {
        readonly from?: number
        readonly to?: number
        readonly timeZone?: string
        readonly buckets?: ProjectAnalytics['historical']['buckets']
    } = {}
): ProjectAnalytics {
    const from = overrides.from ?? Date.UTC(2026, 0, 1)
    const to = overrides.to ?? Date.UTC(2026, 0, 4)
    return {
        range: { from, to },
        projectTimeZone: overrides.timeZone ?? 'UTC',
        historical: {
            publications: {
                published: 0,
                failed: 0,
                ambiguous: 0,
                byDimension: { published: [], failed: [], ambiguous: [] },
            },
            retries: { scheduled: 0 },
            buckets: overrides.buckets ?? [],
        },
    } as unknown as ProjectAnalytics
}

describe('performance shaping', () => {
    it('fills every calendar day in the range, with buckets where they land', () => {
        const days = deliveryDays(
            report({
                buckets: [
                    {
                        bucketDate: '2026-01-02',
                        bucketStartUtc: 0,
                        bucketEndUtc: 0,
                        metrics: metrics({ publicationsPublished: 3, publicationsFailed: 1 }),
                        dimensions: [],
                    } as ProjectAnalytics['historical']['buckets'][number],
                ],
            })
        )
        expect(days).toEqual([
            { date: '2026-01-01', published: 0, failed: 0, ambiguous: 0 },
            { date: '2026-01-02', published: 3, failed: 1, ambiguous: 0 },
            { date: '2026-01-03', published: 0, failed: 0, ambiguous: 0 },
        ])
    })

    it('steps civil days across a daylight-saving change, not 24 hours', () => {
        // Noon in Paris across the 2026 spring-forward (29 March).
        const days = deliveryDays(
            report({
                timeZone: 'Europe/Paris',
                from: Date.UTC(2026, 2, 28, 11),
                to: Date.UTC(2026, 2, 31, 10),
            })
        )
        expect(days.map(day => day.date)).toEqual([
            '2026-03-28',
            '2026-03-29',
            '2026-03-30',
            '2026-03-31',
        ])
    })

    it('reads the headline counters and spots an empty period', () => {
        const full = report()
        ;(full.historical.publications as { published: number }).published = 5
        ;(full.historical.retries as { scheduled: number }).scheduled = 1
        expect(deliveryCounters(full)).toEqual({
            published: 5,
            failed: 0,
            ambiguous: 0,
            retries: 1,
        })
        expect(isEmptyDeliveryReport(deliveryCounters(full))).toBe(false)
        expect(isEmptyDeliveryReport(deliveryCounters(report()))).toBe(true)
    })

    it('merges per-channel outcomes and sorts the busiest first', () => {
        const destinations = deliveryDestinations({
            historical: {
                publications: {
                    byDimension: {
                        published: [
                            {
                                channelId: 'a',
                                channelName: 'Alpha',
                                provider: 'manual',
                                deliveryMode: 'manual',
                                count: 2,
                            },
                            {
                                channelId: 'b',
                                channelName: 'Beta',
                                provider: 'manual',
                                deliveryMode: 'manual',
                                count: 5,
                            },
                        ],
                        failed: [
                            {
                                channelId: 'a',
                                channelName: 'Alpha',
                                provider: 'manual',
                                deliveryMode: 'manual',
                                count: 1,
                            },
                        ],
                        ambiguous: [],
                    },
                },
            },
        })
        expect(destinations.map(row => row.channelId)).toEqual(['b', 'a'])
        expect(destinations[1]).toMatchObject({ published: 2, failed: 1 })
    })

    it('flags incomplete coverage and the previous period', () => {
        expect(
            deliveryCoverageIncomplete({ skippedFactCount: 0, dataQuality: { invalidMetadata: 0 } })
        ).toBe(false)
        expect(
            deliveryCoverageIncomplete({ skippedFactCount: 2, dataQuality: { invalidMetadata: 0 } })
        ).toBe(true)
        expect(previousDeliveryRange({ from: 100, to: 130 })).toEqual({ from: 70, to: 100 })
        expect(previousDeliveryRange({ from: 10, to: 130 })).toEqual({ from: 0, to: 10 })
    })
})
