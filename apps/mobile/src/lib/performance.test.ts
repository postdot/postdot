// cspell:ignore أيام آخر ديسمبر فاشل فاشلان فاشلات فاشلة فاشلتان مؤكد مؤكدان مؤكدات مجدولة مجدولتان مجدولات منشور منشورات منشوران يوم يومان يومًا
import { describe, expect, it } from 'bun:test'

import type { ProjectAnalytics } from './api'
import {
    channelResults,
    deliveryCounters,
    deliveryCoverageIncomplete,
    deliveryDayLabel,
    deliveryDays,
    deliveryDestinations,
    deliveryPeriodLabel,
    engagementIsUnmeasured,
    formatChange,
    hourLabel,
    interactionWeeks,
    isEmptyDeliveryReport,
    previousDeliveryRange,
    projectResults,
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

    it('flags only uninterpretable coverage, not by-design unsupported facts', () => {
        const clean = {
            unknownEventVersions: 0,
            invalidMetadata: 0,
            missingLifecycleState: 0,
            missingAttemptMetadata: 0,
        }
        expect(deliveryCoverageIncomplete({ dataQuality: clean })).toBe(false)
        // The demo seed records unsupported editor actions; those are facts
        // the projection deliberately does not count, not broken coverage.
        expect(
            deliveryCoverageIncomplete({
                dataQuality: { ...clean, unknownEventVersions: 0 },
            })
        ).toBe(false)
        expect(
            deliveryCoverageIncomplete({
                dataQuality: { ...clean, unknownEventVersions: 1 },
            })
        ).toBe(true)
        expect(deliveryCoverageIncomplete({ dataQuality: { ...clean, invalidMetadata: 2 } })).toBe(
            true
        )
        expect(
            deliveryCoverageIncomplete({ dataQuality: { ...clean, missingAttemptMetadata: 1 } })
        ).toBe(true)
        expect(previousDeliveryRange({ from: 100, to: 130 })).toEqual({ from: 70, to: 100 })
        expect(previousDeliveryRange({ from: 10, to: 130 })).toEqual({ from: 0, to: 10 })
    })

    it('reads the real projection shape: one bucket on the last day', () => {
        // The shape the demo API returns for days=30: range is exact-ms
        // window, buckets carry only days with facts, keyed YYYY-MM-DD.
        const to = Date.UTC(2026, 11, 18, 2, 52, 37)
        const days = deliveryDays({
            range: { from: to - 30 * 86_400_000, to },
            projectTimeZone: 'UTC',
            historical: {
                buckets: [
                    {
                        bucketDate: '2026-12-18',
                        metrics: metrics({ publicationsPublished: 11, publicationsCreated: 33 }),
                    },
                ],
            },
        })
        expect(days).toHaveLength(31)
        expect(days.at(-1)).toEqual({
            date: '2026-12-18',
            published: 11,
            failed: 0,
            ambiguous: 0,
        })
        expect(days.filter(day => day.published > 0)).toHaveLength(1)
    })

    it('agrees Arabic day counts and period labels by CLDR category', () => {
        expect(deliveryPeriodLabel('ar', 7, 'آخر {days} أيام')).toBe('آخر ٧ أيام')
        expect(deliveryPeriodLabel('ar', 30, 'آخر {days} أيام')).toBe('آخر ٣٠ يومًا')
        expect(deliveryPeriodLabel('en', 30, 'Last {days} days')).toBe('Last 30 days')
        expect(deliveryDayLabel('ar', '', '2026-12-18', 11, 0, 0)).toBe(
            '١٨ ديسمبر: ١١ منشور، ٠ فاشل، ٠ غير مؤكد'
        )
        expect(deliveryDayLabel('ar', '', '2026-12-18', 5, 2, 3)).toBe(
            '١٨ ديسمبر: ٥ منشورات، ٢ فاشلان، ٣ غير مؤكدات'
        )
    })
})

describe('mobile engagement shaping', () => {
    it('buckets readings into civil weeks and never invents an empty week', () => {
        expect(
            interactionWeeks({
                readings: [
                    { day: '2026-03-02', interactions: 10 },
                    { day: '2026-03-08', interactions: 5 },
                    { day: '2026-03-09', interactions: 7 },
                ],
            })
        ).toEqual([
            { start: '2026-03-02', interactions: 15 },
            { start: '2026-03-09', interactions: 7 },
        ])
        expect(interactionWeeks({ readings: [] })).toEqual([])
        expect(interactionWeeks({ readings: [{ day: '2026-02-28', interactions: 3 }] })).toEqual([
            { start: '2026-02-23', interactions: 3 },
        ])
    })

    it('reports an unmeasured period instead of a zero', () => {
        expect(engagementIsUnmeasured({ measuredPublications: 0 })).toBe(true)
        expect(engagementIsUnmeasured({ measuredPublications: 2 })).toBe(false)
    })
})

describe('what the panels say', () => {
    it('leaves out what nobody measured, and never shows it as zero', () => {
        const destination = { name: 'Harbor', provider: 'bluesky', published: 4, failed: 1 }
        const rows = channelResults(
            [
                { ...destination, channelId: 'a', ambiguous: 1 },
                { ...destination, channelId: 'b', ambiguous: 0 },
                { ...destination, channelId: null, name: null, ambiguous: 0 },
            ],
            {
                channels: [
                    { channelId: 'a', interactions: 0, measuredPublications: 2 },
                    { channelId: 'b', interactions: 0, measuredPublications: 0 },
                ],
            }
        )
        expect(rows.map(({ interactions }) => interactions)).toEqual([0, null, null])
        expect(rows.map(({ troubled }) => troubled)).toEqual([2, 1, 1])
        expect(rows[2]!.name).toBe('bluesky')
    })

    it('gives a change its direction in a sign, in the digits of the language', () => {
        expect(formatChange('en', 0.254)).toBe('↑ 25%')
        expect(formatChange('en', -0.5)).toBe('↓ 50%')
        expect(formatChange('en', 0)).toBe('0%')
        expect(formatChange('fa', 0.25)).toContain('۲۵')
        expect(hourLabel('en', 9)).toBe('09:00')
    })
})

describe('the projects of a workspace', () => {
    const project = (projectId: string, published: number, more = {}) => ({
        projectId,
        projectName: projectId,
        published,
        failed: 0,
        ambiguous: 0,
        interactions: 0,
        measuredPublications: 0,
        ...more,
    })

    it('puts the busiest first and leaves out those with nothing to tell', () => {
        const results = projectResults([
            project('quiet', 0),
            project('small', 2, { measuredPublications: 1, interactions: 0 }),
            project('busy', 9, { failed: 1, ambiguous: 1 }),
            project('stuck', 0, { failed: 3 }),
        ])
        expect(results).toEqual([
            { key: 'busy', name: 'busy', published: 9, troubled: 2, interactions: null },
            { key: 'small', name: 'small', published: 2, troubled: 0, interactions: 0 },
            { key: 'stuck', name: 'stuck', published: 0, troubled: 3, interactions: null },
        ])
    })
})
