import { describe, expect, test } from 'bun:test'

import {
    bestTimeEngagement,
    bestTimeMinimumPublications,
    bestTimeMinimumSlotSample,
    bestTimeWindowDays,
    nextBestTimeInstant,
    scoreBestTimeSlots,
    type BestTimePublication,
} from './best-time'

const hour = 60 * 60 * 1000
const day = 24 * hour
const week = 7 * day

/** 2026-01-05 is a Monday; `now` is a week later so every constructed post is past. */
const baseMonday = Date.UTC(2026, 0, 5, 12)
const now = baseMonday + week

/**
 * Posts on the same weekday at the same UTC hour, `count` weeks apart, all before `now`.
 * `weekdayOffset` shifts the weekday from the base Monday (0 = Monday, 1 = Sunday, …).
 */
function slotPosts(
    count: number,
    weekdayOffset: number,
    hourUtc: number,
    engagement: number
): BestTimePublication[] {
    return Array.from({ length: count }, (_, index) => ({
        publishedAt: baseMonday - weekdayOffset * day - index * week - (12 - hourUtc) * hour,
        engagement,
    }))
}

describe('best-time scoring', () => {
    test('reports insufficient when fewer than the minimum publications have engagement', () => {
        const entries = slotPosts(bestTimeMinimumPublications - 1, 0, 9, 10)
        const result = scoreBestTimeSlots(entries, 'UTC', now)
        expect(result.status).toBe('insufficient')
        if (result.status === 'insufficient') {
            expect(result.sampleSize).toBe(bestTimeMinimumPublications - 1)
        }
    })

    test('reports insufficient when no publication has engagement data', () => {
        const entries = Array.from({ length: 30 }, (_, index) => ({
            publishedAt: now - index * day,
            engagement: null,
        }))
        const result = scoreBestTimeSlots(entries, 'UTC', now)
        expect(result.status).toBe('insufficient')
        if (result.status === 'insufficient') {
            expect(result.sampleSize).toBe(0)
        }
    })

    test('ignores publications older than the window', () => {
        const recent = slotPosts(bestTimeMinimumPublications, 0, 9, 10)
        const old = Array.from({ length: 50 }, (_, index) => ({
            publishedAt: now - (bestTimeWindowDays + 1 + index) * day,
            engagement: 1000,
        }))
        const result = scoreBestTimeSlots([...recent, ...old], 'UTC', now)
        expect(result.status).toBe('ok')
        if (result.status === 'ok') {
            expect(result.sampleSize).toBe(bestTimeMinimumPublications)
        }
    })

    test('ranks slots by median engagement normalized over the channel median', () => {
        // 20 posts Monday 09:00 UTC at engagement 10, 20 posts Monday 18:00 UTC at 30.
        // Channel median is 20; the 18:00 slot scores 1.5, the 09:00 slot scores 0.5.
        const morning = slotPosts(20, 0, 9, 10)
        const evening = slotPosts(20, 0, 18, 30)
        const result = scoreBestTimeSlots([...morning, ...evening], 'UTC', now)
        expect(result.status).toBe('ok')
        if (result.status === 'ok') {
            expect(result.slots[0]!.hour).toBe(18)
            expect(result.slots[0]!.score).toBeCloseTo(1.5)
            expect(result.slots[1]!.hour).toBe(9)
            expect(result.slots[1]!.score).toBeCloseTo(0.5)
            expect(result.sampleSize).toBe(40)
        }
    })

    test('does not rank a slot with fewer than the minimum sample', () => {
        // 20 posts each in a distinct slot, plus 2 more sharing one slot.
        // No slot reaches 3 posts, so nothing is ranked.
        const spread = Array.from({ length: bestTimeMinimumPublications }, (_, index) => ({
            publishedAt: baseMonday - index * day - (index % 24) * hour,
            engagement: 10,
        }))
        const pair = [
            { publishedAt: baseMonday - 3 * hour, engagement: 100 },
            { publishedAt: baseMonday - week - 3 * hour, engagement: 100 },
        ]
        const result = scoreBestTimeSlots([...spread, ...pair], 'UTC', now)
        expect(result.status).toBe('insufficient')
    })

    test('buckets by weekday and hour in the project time zone, not UTC', () => {
        // Asia/Tokyo has no DST: always UTC+9. A post at 00:00 UTC on a Monday
        // lands in the Monday 09:00 Tokyo slot, not the Monday 00:00 UTC slot.
        const tokyoPosts = Array.from({ length: bestTimeMinimumPublications }, (_, index) => ({
            publishedAt: baseMonday - index * week - 12 * hour,
            engagement: 10 + index,
        }))
        const result = scoreBestTimeSlots(tokyoPosts, 'Asia/Tokyo', now)
        expect(result.status).toBe('ok')
        if (result.status === 'ok') {
            expect(result.slots[0]!.weekday).toBe(1)
            expect(result.slots[0]!.hour).toBe(9)
        }
    })

    test('returns slots sorted by score descending with sample sizes', () => {
        const low = slotPosts(10, 0, 8, 5)
        const high = slotPosts(10, 0, 20, 50)
        const mid = slotPosts(20, 0, 13, 20)
        const result = scoreBestTimeSlots([...low, ...high, ...mid], 'UTC', now)
        expect(result.status).toBe('ok')
        if (result.status === 'ok') {
            const scores = result.slots.map(slot => slot.score)
            expect([...scores].sort((a, b) => b - a)).toEqual(scores)
            for (const slot of result.slots) {
                expect(slot.sampleSize).toBeGreaterThanOrEqual(bestTimeMinimumSlotSample)
            }
        }
    })

    test('caps the ranked slots at the top count', () => {
        // 4 slots with 5 posts each at different engagement levels.
        const entries: BestTimePublication[] = []
        for (let slot = 0; slot < 4; slot++) {
            entries.push(...slotPosts(5, slot, 9, 10 + slot * 10))
        }
        const result = scoreBestTimeSlots(entries, 'UTC', now, { topSlots: 2 })
        expect(result.status).toBe('ok')
        if (result.status === 'ok') {
            expect(result.slots.length).toBe(2)
        }
    })

    test('reports insufficient when every measured post has zero engagement', () => {
        const entries = slotPosts(25, 0, 9, 0)
        const result = scoreBestTimeSlots(entries, 'UTC', now)
        expect(result.status).toBe('insufficient')
    })
})

describe('best-time engagement signal', () => {
    test('picks the strongest shared signal, likes before views', () => {
        expect(
            bestTimeEngagement([
                { metricName: 'views', value: 5000 },
                { metricName: 'likeCount', value: 42 },
            ])
        ).toBe(42)
    })

    test('returns null when no metric was measured', () => {
        expect(bestTimeEngagement([{ metricName: 'likeCount', value: null }])).toBeNull()
        expect(bestTimeEngagement([])).toBeNull()
    })

    test('falls back to views when nothing stronger was measured', () => {
        expect(bestTimeEngagement([{ metricName: 'views', value: 500 }])).toBe(500)
    })
})

describe('next best-time instant', () => {
    test('finds the next occurrence of a weekday and hour', () => {
        const after = Date.UTC(2026, 0, 5, 12)
        const instant = nextBestTimeInstant(after, { weekday: 2, hour: 9 }, 'UTC')
        expect(instant).toBe(Date.UTC(2026, 0, 6, 9))
    })

    test('returns the same day when the hour is still ahead', () => {
        const after = Date.UTC(2026, 0, 5, 8)
        const instant = nextBestTimeInstant(after, { weekday: 1, hour: 9 }, 'UTC')
        expect(instant).toBe(Date.UTC(2026, 0, 5, 9))
    })

    test('resolves the hour in the project time zone across a DST boundary', () => {
        // Europe/Paris sprang forward on 2026-03-29: 02:00 became 03:00.
        // After 2026-03-28 12:00 UTC (a Saturday), the next Monday is 2026-03-30,
        // already in CEST (UTC+2), so 09:00 Paris is 07:00 UTC.
        const after = Date.UTC(2026, 2, 28, 12)
        const instant = nextBestTimeInstant(after, { weekday: 1, hour: 9 }, 'Europe/Paris')
        expect(instant).toBe(Date.UTC(2026, 2, 30, 7))
    })

    test('skips a spring-forward gap hour to the first valid minute', () => {
        // Europe/Paris on 2026-03-29 (a Sunday): 02:00 does not exist.
        const after = Date.UTC(2026, 2, 28, 12)
        const instant = nextBestTimeInstant(after, { weekday: 0, hour: 2 }, 'Europe/Paris')
        expect(instant).not.toBeNull()
        const check = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Europe/Paris',
            weekday: 'short',
            hour: '2-digit',
            hourCycle: 'h23',
        }).format(instant!)
        expect(check).toContain('Sun')
    })
})
