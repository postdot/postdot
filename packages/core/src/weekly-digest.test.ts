import { describe, expect, test } from 'bun:test'

import { formatAssistantLocalTime } from './assistant-local-time'
import {
    createWeeklyDigestSchedule,
    isKnownTimeZone,
    nextWeeklyDigestInstant,
    selectWeeklyDigestTopPosts,
    weeklyDigestDefaultHour,
    weeklyDigestDefaultWeekday,
    weeklyDigestEngagementLabel,
    weeklyDigestNextRange,
    weeklyDigestPayloadHasData,
    weeklyDigestPostSignal,
    weeklyDigestRange,
    weeklyDigestWeekStart,
    weeklyDigestPayload,
    type WeeklyDigestCandidate,
    type WeeklyDigestPayload,
} from './weekly-digest'

const hours = 60 * 60 * 1000

function candidate(
    id: string,
    metrics: Readonly<Record<string, number | null>>,
    publishedAt = 0
): WeeklyDigestCandidate {
    return {
        postId: `post-${id}`,
        publicationId: id,
        title: `Title ${id}`,
        channelName: 'Mastodon',
        publishedAt,
        metrics: Object.entries(metrics).map(([metricName, value]) => ({ metricName, value })),
    }
}

function payload(overrides: Partial<WeeklyDigestPayload>): WeeklyDigestPayload {
    return {
        projectId: 'project-1',
        projectName: 'Field notes',
        weekStart: '2026-12-21',
        timeZone: 'Europe/Paris',
        week: { from: Date.UTC(2026, 11, 14, 8), to: Date.UTC(2026, 11, 21, 8) },
        nextWeek: { from: Date.UTC(2026, 11, 21, 8), to: Date.UTC(2026, 11, 28, 8) },
        published: { total: 0, channels: [] },
        waiting: { failed: 0, ambiguous: 0, manualDue: 0 },
        planned: { scheduled: 0, toConfirm: 0 },
        topPosts: [],
        ...overrides,
    }
}

describe('weekly digest schedule', () => {
    test('defaults to Monday 09:00', () => {
        expect(weeklyDigestDefaultWeekday).toBe(1)
        expect(weeklyDigestDefaultHour).toBe(9)
    })

    test('resolves the next local Monday at 09:00 in the member own zone', () => {
        const schedule = createWeeklyDigestSchedule({
            weekday: 1,
            hour: 9,
            timeZone: 'Europe/Paris',
        })
        // Monday 2026-12-14 09:00 Paris is 08:00 UTC in winter.
        expect(nextWeeklyDigestInstant(Date.UTC(2026, 11, 12), schedule)).toBe(
            Date.UTC(2026, 11, 14, 8)
        )
        // Monday 2026-07-06 09:00 Paris is 07:00 UTC in summer.
        expect(nextWeeklyDigestInstant(Date.UTC(2026, 6, 1), schedule)).toBe(
            Date.UTC(2026, 6, 6, 7)
        )
    })

    test('keeps the local hour across the spring change', () => {
        const schedule = createWeeklyDigestSchedule({
            weekday: 1,
            hour: 9,
            timeZone: 'Europe/Paris',
        })
        // Paris moves to summer time on 2027-03-28; the Monday after still reads 09:00 local.
        const instant = nextWeeklyDigestInstant(Date.UTC(2027, 2, 27), schedule)
        expect(formatAssistantLocalTime(instant, 'Europe/Paris')).toBe('2027-03-29 09:00')
        expect(instant).toBe(Date.UTC(2027, 2, 29, 7))
    })

    test('moves a skipped wall clock to the first valid minute', () => {
        // Paris skips 02:00 to 03:00 on 2027-03-28.
        const schedule = createWeeklyDigestSchedule({
            weekday: 0,
            hour: 2,
            timeZone: 'Europe/Paris',
        })
        const instant = nextWeeklyDigestInstant(Date.UTC(2027, 2, 25), schedule)
        expect(formatAssistantLocalTime(instant, 'Europe/Paris')).toBe('2027-03-28 03:00')
    })

    test('refuses an hour or a zone it cannot schedule', () => {
        expect(() => createWeeklyDigestSchedule({ weekday: 7, hour: 9, timeZone: 'UTC' })).toThrow()
        expect(() =>
            createWeeklyDigestSchedule({ weekday: 1, hour: 24, timeZone: 'UTC' })
        ).toThrow()
        expect(() =>
            createWeeklyDigestSchedule({ weekday: 1, hour: 9, timeZone: 'Mars/Olympus' })
        ).toThrow()
        expect(isKnownTimeZone('Europe/Paris')).toBe(true)
        expect(isKnownTimeZone('Mars/Olympus')).toBe(false)
    })
})

describe('weekly digest week boundaries', () => {
    test('a week key is the local Monday, whatever weekday the digest lands on', () => {
        // Monday 2026-12-21 09:00 Paris, and Wednesday 2026-12-23 18:00 Paris, are one week.
        expect(weeklyDigestWeekStart(Date.UTC(2026, 11, 21, 8), 'Europe/Paris')).toBe('2026-12-21')
        expect(weeklyDigestWeekStart(Date.UTC(2026, 11, 23, 17), 'Europe/Paris')).toBe('2026-12-21')
        // Sunday belongs to the week that started on the Monday before it.
        expect(weeklyDigestWeekStart(Date.UTC(2026, 11, 27, 12), 'Europe/Paris')).toBe('2026-12-21')
    })

    test('a week key is stable across a daylight saving change', () => {
        const monday = nextWeeklyDigestInstant(
            Date.UTC(2027, 2, 23),
            createWeeklyDigestSchedule({ weekday: 1, hour: 9, timeZone: 'Europe/Paris' })
        )
        expect(weeklyDigestWeekStart(monday, 'Europe/Paris')).toBe('2027-03-29')
        // The same week the Monday before the change reads the same key in a zone that shifts.
        expect(weeklyDigestWeekStart(Date.UTC(2027, 2, 31, 22), 'Europe/Paris')).toBe('2027-03-29')
        expect(weeklyDigestWeekStart(monday, 'America/New_York')).toBe('2027-03-29')
    })

    test('the digest covers the seven days before it and announces the seven after', () => {
        const at = Date.UTC(2026, 11, 21, 8)
        expect(weeklyDigestRange(at)).toEqual({ from: at - 7 * 24 * 60 * 60 * 1000, to: at })
        expect(weeklyDigestNextRange(at)).toEqual({ from: at, to: at + 7 * 24 * 60 * 60 * 1000 })
    })
})

describe('weekly digest engagement vocabulary', () => {
    test('one shared word per metric family, across providers', () => {
        expect(weeklyDigestEngagementLabel('like_count')).toBe('likes')
        expect(weeklyDigestEngagementLabel('likeCount')).toBe('likes')
        expect(weeklyDigestEngagementLabel('favourites_count')).toBe('likes')
        expect(weeklyDigestEngagementLabel('reactions')).toBe('likes')
        expect(weeklyDigestEngagementLabel('impression_count')).toBe('views')
        expect(weeklyDigestEngagementLabel('followers_count')).toBeNull()
    })

    test('a post reports its strongest measured signal, reach last', () => {
        expect(
            weeklyDigestPostSignal([
                { metricName: 'impression_count', value: 9_000 },
                { metricName: 'like_count', value: 42 },
            ])
        ).toEqual({ label: 'likes', metricName: 'like_count', value: 42 })
        expect(
            weeklyDigestPostSignal([
                { metricName: 'like_count', value: null },
                { metricName: 'views', value: 120 },
            ])
        ).toEqual({ label: 'views', metricName: 'views', value: 120 })
        expect(weeklyDigestPostSignal([{ metricName: 'likeCount', value: null }])).toBeNull()
    })
})

describe('weekly digest best posts', () => {
    test('keeps the three strongest posts and leaves the rest out', () => {
        const top = selectWeeklyDigestTopPosts([
            candidate('a', { like_count: 12 }),
            candidate('b', { like_count: 51 }),
            candidate('c', { like_count: 30 }),
            candidate('d', { like_count: 3 }),
            candidate('e', { like_count: 44 }),
        ])
        expect(top.map(post => post.publicationId)).toEqual(['b', 'e', 'c'])
        expect(top[0]).toMatchObject({ label: 'likes', value: 51, title: 'Title b' })
    })

    test('a liked post outranks a merely viewed one', () => {
        const top = selectWeeklyDigestTopPosts([
            candidate('viewed', { impression_count: 40_000 }),
            candidate('liked', { favourites_count: 2 }),
        ])
        expect(top.map(post => post.publicationId)).toEqual(['liked', 'viewed'])
        expect(top[0]?.label).toBe('likes')
    })

    test('leaves out posts no provider measured, and breaks ties deterministically', () => {
        const top = selectWeeklyDigestTopPosts([
            candidate('unmeasured', { like_count: null }),
            candidate('unknown', { followers_count: 900 }),
            candidate('older', { like_count: 10 }, 1_000),
            candidate('newer', { like_count: 10 }, 2_000),
        ])
        expect(top.map(post => post.publicationId)).toEqual(['newer', 'older'])
    })
})

describe('weekly digest payload', () => {
    test('a quiet week is empty in one place, not a column of zeros', () => {
        expect(weeklyDigestPayloadHasData(payload({}))).toBe(false)
        expect(weeklyDigestPayloadHasData(payload({ published: { total: 1, channels: [] } }))).toBe(
            true
        )
        expect(
            weeklyDigestPayloadHasData(payload({ planned: { scheduled: 0, toConfirm: 1 } }))
        ).toBe(true)
    })

    test('carries the member zone so dates render in their own calendar', () => {
        const snapshot = {
            projectId: 'project-1',
            projectName: 'Field notes',
            weekStart: '2026-12-21',
            week: weeklyDigestRange(Date.UTC(2026, 11, 21, 8)),
            nextWeek: weeklyDigestNextRange(Date.UTC(2026, 11, 21, 8)),
            published: { total: 0, channels: [] },
            waiting: { failed: 0, ambiguous: 0, manualDue: 0 },
            planned: { scheduled: 0, toConfirm: 0 },
            topPosts: [],
        }
        const built = weeklyDigestPayload(snapshot, 'Asia/Tokyo')
        expect(built.timeZone).toBe('Asia/Tokyo')
        expect(built.week.to - built.week.from).toBe(7 * 24 * hours)
    })
})
