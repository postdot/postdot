import { describe, expect, it } from 'bun:test'

import {
    channelPerformance,
    completeWeeks,
    delta,
    drawnWeekSpan,
    engagementComparisonIsHonest,
    fitLabel,
    heatBucket,
    heatGrid,
    labelCharactersFor,
    performanceToolbarVisible,
    providerCatalog,
    seriesColors,
    shiftDayKey,
    summaryOf,
    weekdayNames,
    weekStartKey,
    weeklyCadence,
    weeklyEngagement,
} from './performance-dashboard'

describe('complete weeks', () => {
    it('keeps the first partial week and the week still running, clipped to the period', () => {
        // 2 Nov 2026 is a Monday; the period starts on Wednesday 4 Nov and ends on 3 Dec.
        // The first week only covers Wednesday to Sunday inside the period, so it stays
        // in the list with its covered start on the 4th instead of dropping its days.
        const days = Array.from({ length: 30 }, (_, index) => ({
            date: shiftDayKey('2026-11-04', index),
        }))
        const weeks = completeWeeks(days)

        expect(weeks.map(week => week.start)).toEqual([
            '2026-11-02',
            '2026-11-09',
            '2026-11-16',
            '2026-11-23',
            '2026-11-30',
        ])
        expect(weeks[0]!).toEqual({
            start: '2026-11-02',
            end: '2026-11-08',
            coveredFrom: '2026-11-04',
        })
        // The last week has not ended: it stops at the period's last day rather than
        // inventing four days nobody has lived yet.
        expect(weeks[4]!).toEqual({
            start: '2026-11-30',
            end: '2026-12-03',
            coveredFrom: '2026-11-30',
        })
    })

    it('draws the only week of a period that starts and ends inside one partial week', () => {
        const days = Array.from({ length: 5 }, (_, index) => ({
            date: shiftDayKey('2026-11-04', index),
        }))
        expect(completeWeeks(days)).toEqual([
            { start: '2026-11-02', end: '2026-11-08', coveredFrom: '2026-11-04' },
        ])
        expect(completeWeeks([{ date: '2026-11-08' }])).toEqual([
            { start: '2026-11-02', end: '2026-11-08', coveredFrom: '2026-11-08' },
        ])
    })

    it('draws nothing when the period holds no full day at all', () => {
        expect(completeWeeks([])).toEqual([])
    })

    it('finds the Monday that opens a week, including across a month boundary', () => {
        expect(weekStartKey('2026-11-04')).toBe('2026-11-02')
        expect(weekStartKey('2026-11-02')).toBe('2026-11-02')
        expect(weekStartKey('2026-12-01')).toBe('2026-11-30')
    })
})

describe('weekly engagement', () => {
    it('adds each channel separately inside a week and totals the week', () => {
        const weeks = completeWeeks(
            Array.from({ length: 14 }, (_, index) => ({ date: shiftDayKey('2026-11-02', index) }))
        )
        const result = weeklyEngagement(
            [
                { day: '2026-11-03', channelId: 'a', interactions: 10 },
                { day: '2026-11-04', channelId: 'a', interactions: 5 },
                { day: '2026-11-05', channelId: 'b', interactions: 7 },
                { day: '2026-11-10', channelId: 'b', interactions: 2 },
            ],
            weeks
        )

        expect(result).toHaveLength(2)
        expect(result[0]).toMatchObject({ start: '2026-11-02', end: '2026-11-08', total: 22 })
        expect(result[0]!.perChannel.get('a')).toBe(15)
        expect(result[0]!.perChannel.get('b')).toBe(7)
        expect(result[1]).toMatchObject({ start: '2026-11-09', end: '2026-11-15', total: 2 })
    })

    it('counts the readings of the first partial week instead of dropping them', () => {
        const weeks = completeWeeks(
            Array.from({ length: 30 }, (_, index) => ({ date: shiftDayKey('2026-11-04', index) }))
        )
        const result = weeklyEngagement(
            [
                { day: '2026-11-04', channelId: 'a', interactions: 6 },
                { day: '2026-11-05', channelId: 'b', interactions: 4 },
            ],
            weeks
        )

        expect(result).toHaveLength(5)
        expect(result[0]).toMatchObject({
            start: '2026-11-02',
            end: '2026-11-08',
            coveredFrom: '2026-11-04',
            total: 10,
        })
    })

    it('reads a week with a zero reading as measured zero and a week with none as missing', () => {
        const weeks = completeWeeks(
            Array.from({ length: 14 }, (_, index) => ({ date: shiftDayKey('2026-11-02', index) }))
        )
        const result = weeklyEngagement(
            [{ day: '2026-11-03', channelId: 'a', interactions: 0 }],
            weeks
        )

        expect(result).toHaveLength(2)
        expect(result[0]!.total).toBe(0)
        expect(result[0]!.perChannel.get('a')).toBe(0)
        expect(result[1]!.total).toBeNull()
        expect(result[1]!.perChannel.has('a')).toBe(false)
    })

    it('spans from the first drawn week covered start to the last drawn week covered end', () => {
        // The still-running last week stops at the period end (3 Dec) and the first partial
        // week starts at the period start (4 Nov), so a span named by week starts alone
        // would repeat one date when only that week is drawn and claim days before the
        // period when the partial week is.
        const weeks = completeWeeks(
            Array.from({ length: 30 }, (_, index) => ({ date: shiftDayKey('2026-11-04', index) }))
        )
        const engagement = weeklyEngagement([], weeks)

        expect(drawnWeekSpan(engagement)).toEqual({
            from: '2026-11-04',
            to: '2026-12-03',
            count: 5,
        })
        expect(drawnWeekSpan(engagement.slice(4))).toEqual({
            from: '2026-11-30',
            to: '2026-12-03',
            count: 1,
        })
        // A hand-built week without a covered start names its span from its Monday.
        expect(
            drawnWeekSpan([
                { start: '2026-11-02', end: '2026-11-08', total: 0, perChannel: new Map() },
            ])
        ).toEqual({ from: '2026-11-02', to: '2026-11-08', count: 1 })
        expect(drawnWeekSpan([])).toBeNull()
    })
})

describe('weekly cadence', () => {
    const weeks = [{ start: '2026-11-02', end: '2026-11-08' }]

    it('refuses to score a week with fewer than three readings', () => {
        const [week] = weeklyCadence(
            [{ date: '2026-11-03', published: 2, failed: 0, ambiguous: 0 }],
            [
                { day: '2026-11-03', channelId: 'a', interactions: 4 },
                { day: '2026-11-03', channelId: 'b', interactions: 90 },
            ],
            weeks
        )

        expect(week).toEqual({
            start: '2026-11-02',
            published: 2,
            medianInteractions: null,
            sample: 2,
        })
    })

    it('takes the median of the readings once the week holds three', () => {
        const [week] = weeklyCadence(
            [{ date: '2026-11-03', published: 4, failed: 0, ambiguous: 0 }],
            [
                { day: '2026-11-03', channelId: 'a', interactions: 4 },
                { day: '2026-11-03', channelId: 'b', interactions: 90 },
                { day: '2026-11-04', channelId: 'c', interactions: 11 },
                { day: '2026-11-05', channelId: 'd', interactions: 900 },
            ],
            weeks
        )

        expect(week!.medianInteractions).toBe(50.5)
        expect(week!.sample).toBe(4)
        expect(week!.published).toBe(4)
    })

    it('keeps a week with nothing published and nothing measured in the list', () => {
        const twoWeeks = [...weeks, { start: '2026-11-09', end: '2026-11-15' }]
        const result = weeklyCadence(
            [
                { date: '2026-11-03', published: 2, failed: 0, ambiguous: 0 },
                { date: '2026-11-10', published: 0, failed: 0, ambiguous: 0 },
            ],
            [
                { day: '2026-11-03', channelId: 'a', interactions: 4 },
                { day: '2026-11-03', channelId: 'b', interactions: 90 },
                { day: '2026-11-04', channelId: 'c', interactions: 11 },
            ],
            twoWeeks
        )

        expect(result).toHaveLength(2)
        expect(result[1]).toEqual({
            start: '2026-11-09',
            published: 0,
            medianInteractions: null,
            sample: 0,
        })
    })
})

describe('channel rows', () => {
    const catalog = providerCatalog([
        {
            provider: 'bluesky',
            publicationMetrics: [{ role: 'likes' }, { role: 'reach' }],
            accountMetrics: [{ role: 'followers' }],
        },
        { provider: 'discord', publicationMetrics: [], accountMetrics: [] },
    ])

    it('reads a measured zero as zero and an unmeasurable platform as unknown', () => {
        const measured = channelPerformance({
            channelId: 'one',
            channelName: 'One',
            provider: 'bluesky',
            catalog,
            delivery: { published: 3, failed: 1, ambiguous: 0 },
            engagement: {
                interactions: 0,
                measuredPublications: 2,
                reach: 0,
                followers: 640,
                lastCollectedAt: null,
            },
        })
        const unmeasurable = channelPerformance({
            channelId: 'two',
            channelName: 'Two',
            provider: 'discord',
            catalog,
            delivery: { published: 2, failed: 0, ambiguous: 0 },
            engagement: null,
        })

        expect(measured).toMatchObject({
            interactions: 0,
            reach: 0,
            followers: 640,
            reportsEngagement: true,
        })
        expect(unmeasurable).toMatchObject({
            interactions: null,
            followers: null,
            reach: null,
            reportsEngagement: false,
        })
    })

    it('reads a capable channel that was never measured as uncollected, not as zero', () => {
        const base = {
            channelId: 'one',
            channelName: 'One',
            provider: 'bluesky',
            catalog,
            delivery: { published: 3, failed: 1, ambiguous: 0 },
        }
        const noEngagementRow = channelPerformance({ ...base, engagement: null })
        const nothingMeasured = channelPerformance({
            ...base,
            engagement: {
                interactions: 0,
                measuredPublications: 0,
                reach: null,
                followers: 640,
                lastCollectedAt: null,
            },
        })

        expect(noEngagementRow).toMatchObject({
            interactions: null,
            reach: null,
            followers: null,
            lastCollectedAt: null,
            reportsEngagement: true,
        })
        // An account number collected on its own still shows; the publication
        // interactions stay unknown until a publication was measured.
        expect(nothingMeasured).toMatchObject({
            interactions: null,
            followers: 640,
            reportsEngagement: true,
        })
    })
})

describe('comparison honesty', () => {
    it('compares only when the earlier window holds its own readings', () => {
        const window = { from: 1_000, to: 2_000 }
        expect(engagementComparisonIsHonest({ lastCollectedAt: 1_500 }, window)).toBe(true)
        expect(engagementComparisonIsHonest({ lastCollectedAt: 2_500 }, window)).toBe(false)
        expect(engagementComparisonIsHonest({ lastCollectedAt: null }, window)).toBe(false)
    })

    it('reports no change rather than a fake one', () => {
        expect(delta({ current: 41, previous: 35, comparable: true })).toBeCloseTo(0.171, 3)
        expect(delta({ current: 41, previous: 0, comparable: true })).toBeNull()
        expect(delta({ current: 41, previous: 35, comparable: false })).toBeNull()
    })

    it('sums the period and keeps an unmeasured engagement aside', () => {
        const days = [
            { date: '2026-11-01', published: 2, failed: 1, ambiguous: 0 },
            { date: '2026-11-02', published: 3, failed: 0, ambiguous: 1 },
        ]
        expect(summaryOf(days, null, 0)).toMatchObject({
            published: 5,
            failed: 1,
            ambiguous: 1,
            interactions: null,
            reach: null,
        })
        expect(
            summaryOf(
                days,
                {
                    interactionTotal: 120,
                    reachTotal: null,
                    reachChannels: 0,
                    measuredPublications: 4,
                },
                2
            )
        ).toMatchObject({ interactions: 120, reach: null, measuredPublications: 4 })
    })
})

describe('best-time grid', () => {
    it('leaves an unscored slot unknown instead of average', () => {
        expect(heatBucket(null)).toBe('none')
        expect(heatBucket(0.5)).toBe('b1')
        expect(heatBucket(1)).toBe('b3')
        expect(heatBucket(2)).toBe('b5')
    })

    it('covers every weekday and band, with the scored cells carrying their sample', () => {
        const grid = heatGrid({
            bucketHours: 3,
            cells: [{ weekday: 2, hour: 9, score: 1.4, sampleSize: 12 }],
        })

        expect(grid.columns).toEqual([0, 3, 6, 9, 12, 15, 18, 21])
        expect(grid.cells).toHaveLength(7 * 8)
        const scored = grid.cells.find(cell => cell.weekday === 2 && cell.hour === 9)
        expect(scored).toMatchObject({ score: 1.4, sample: 12, bucket: 'b4' })
        expect(grid.cells.filter(cell => cell.score === null)).toHaveLength(55)
    })

    it('returns nothing to draw when the sample is insufficient', () => {
        expect(heatGrid(null)).toEqual({ columns: [], cells: [] })
    })
})

describe('weekday names', () => {
    it('names the week Monday first in UTC, so the zone cannot shift a name back a day', () => {
        // 2024-01-01 was a Monday. Read at midnight UTC, a western zone would name
        // that instant Sunday unless the formatter also reads the day in UTC.
        expect(weekdayNames('en')).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    })
})

describe('labels and colours', () => {
    it('shortens a long name at the budget with an ellipsis, never mid-word cut', () => {
        expect(fitLabel('fieldnotes.bsky.social', 22)).toBe('fieldnotes.bsky.social')
        expect(fitLabel('fieldnotes.bsky.social', 12)).toBe('fieldnotes.…')
        expect(fitLabel('Field Notes Page', 8)).toBe('Field N…')
        expect(fitLabel('anything', 0)).toBe('…')
    })

    it('reserves a label column that grows with the plot but stays bounded', () => {
        expect(labelCharactersFor(320)).toBe(15)
        expect(labelCharactersFor(76)).toBe(8)
        expect(labelCharactersFor(2000)).toBe(22)
    })

    it('gives a channel the same colour whatever order the rows arrive in', () => {
        const forward = seriesColors(['b', 'a', 'c'])
        const backward = seriesColors(['c', 'b', 'a', 'a'])

        expect(forward.get('a')).toBe('var(--chart-series-1)')
        expect(backward.get('a')).toBe('var(--chart-series-1)')
        expect(forward).toEqual(backward)
        expect(seriesColors(Array.from({ length: 8 }, (_, index) => `c${index}`)).get('c7')).toBe(
            'var(--chart-series-6)'
        )
    })
})

describe('performance toolbar visibility', () => {
    it('hides the toolbars over a record with nothing published yet and nothing active', () => {
        expect(
            performanceToolbarVisible({ hasPublishedHistory: false, hasActiveFilter: false })
        ).toBe(false)
    })

    it('keeps the toolbars when the record has history the current view missed', () => {
        // A period or filter can narrow a published record to zero; the controls that
        // widen or clear it must stay, or the empty page becomes a dead end.
        expect(
            performanceToolbarVisible({ hasPublishedHistory: true, hasActiveFilter: false })
        ).toBe(true)
        expect(
            performanceToolbarVisible({ hasPublishedHistory: true, hasActiveFilter: true })
        ).toBe(true)
    })

    it('keeps the toolbars for an active filter even on an empty record, so it can be cleared', () => {
        expect(
            performanceToolbarVisible({ hasPublishedHistory: false, hasActiveFilter: true })
        ).toBe(true)
    })

    it('keeps the toolbars while the history is still unknown', () => {
        expect(
            performanceToolbarVisible({ hasPublishedHistory: null, hasActiveFilter: false })
        ).toBe(true)
        expect(
            performanceToolbarVisible({ hasPublishedHistory: null, hasActiveFilter: true })
        ).toBe(true)
    })
})
