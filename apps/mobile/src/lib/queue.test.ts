import { describe, expect, it } from 'bun:test'

import {
    buildMonthGrid,
    dayKey,
    deliveredAt,
    groupByDay,
    groupQueue,
    mergePage,
    type QueuePublication,
} from './queue'

function publication(overrides: Partial<QueuePublication> = {}): QueuePublication {
    return {
        id: 'pub-1',
        postId: 'post-1',
        channelId: 'channel-1',
        channelName: 'Blog',
        channelProfileId: 'manual-message',
        state: 'scheduled',
        draftRevision: 1,
        scheduledAt: null,
        publishedAt: null,
        deliveryMode: 'automatic',
        reviewState: 'compatible',
        postTitle: 'Launch',
        sourceExcerpt: 'Launch excerpt',
        draftReviewState: 'compatible',
        errorMessage: null,
        mediaCount: 0,
        mediaAssetIds: [],
        externalUrl: null,
        tagIds: [],
        unresolvedCommentCount: 0,
        assigneeUserId: null,
        clientReview: null,
        ...overrides,
    }
}

describe('deliveredAt', () => {
    it('shows the published time for published work and the schedule otherwise', () => {
        expect(
            deliveredAt(publication({ state: 'published', scheduledAt: 100, publishedAt: 200 }))
        ).toBe(200)
        expect(
            deliveredAt(publication({ state: 'published', scheduledAt: 100, publishedAt: null }))
        ).toBe(100)
        expect(
            deliveredAt(publication({ state: 'scheduled', scheduledAt: 100, publishedAt: 200 }))
        ).toBe(100)
        expect(deliveredAt(publication({ state: 'draft', scheduledAt: null }))).toBeNull()
    })
})

const now = new Date(2026, 11, 10, 12).getTime()

describe('groupQueue', () => {
    it('puts failures and uncertain outcomes in needs attention', () => {
        const groups = groupQueue(
            [
                publication({ id: 'a', state: 'failed' }),
                publication({ id: 'b', state: 'ambiguous' }),
            ],
            now
        )
        expect(groups.attention.map(item => item.id)).toEqual(['a', 'b'])
    })
    it('puts due manual publications in needs attention', () => {
        const due = publication({
            id: 'due',
            deliveryMode: 'manual',
            scheduledAt: now - 3_600_000,
        })
        const future = publication({
            id: 'future',
            deliveryMode: 'manual',
            scheduledAt: now + 3_600_000,
        })
        const groups = groupQueue([future, due], now)
        expect(groups.attention.map(item => item.id)).toEqual(['due'])
        expect(groups.days.flatMap(day => day.items).map(item => item.id)).toEqual(['future'])
    })
    it('flags review-required drafts and keeps plain drafts separate', () => {
        const groups = groupQueue(
            [
                publication({ id: 'draft', state: 'draft' }),
                publication({ id: 'review', state: 'draft', draftReviewState: 'review_required' }),
            ],
            now
        )
        expect(groups.drafts.map(item => item.id)).toEqual(['draft'])
        expect(groups.attention.map(item => item.id)).toEqual(['review'])
    })
    it('groups upcoming work by day in the zone and files undated work last', () => {
        const todayMorning = Date.UTC(2026, 11, 10, 9)
        const tomorrowMorning = Date.UTC(2026, 11, 11, 9)
        const groups = groupQueue(
            [
                publication({ id: 'later', scheduledAt: Date.UTC(2026, 11, 13, 9) }),
                publication({ id: 'undated', scheduledAt: null }),
                publication({ id: 'tomorrow', scheduledAt: tomorrowMorning }),
                publication({ id: 'today', scheduledAt: todayMorning }),
                publication({ id: 'draft', state: 'draft' }),
            ],
            now,
            'UTC'
        )
        expect(groups.days.map(day => day.dayKey)).toEqual([
            '2026-12-10',
            '2026-12-11',
            '2026-12-13',
        ])
        expect(groups.days[0]?.items.map(item => item.id)).toEqual(['today'])
        expect(groups.drafts.map(item => item.id)).toEqual(['undated', 'draft'])
    })
    it('keeps planned work in its own group, out of the scheduled days', () => {
        const groups = groupQueue(
            [
                publication({
                    id: 'later-planned',
                    state: 'planned',
                    scheduledAt: now + 86_400_000,
                }),
                publication({ id: 'soon-planned', state: 'planned', scheduledAt: now + 3_600_000 }),
                publication({ id: 'scheduled', scheduledAt: now + 3_600_000 }),
            ],
            now,
            'UTC'
        )
        expect(groups.planned.map(item => item.id)).toEqual(['soon-planned', 'later-planned'])
        expect(groups.days.flatMap(day => day.items).map(item => item.id)).toEqual(['scheduled'])
        expect(groups.drafts).toHaveLength(0)
    })
    it('sorts published newest first and drops cancelled work', () => {
        const groups = groupQueue(
            [
                publication({ id: 'old', state: 'published', publishedAt: 100 }),
                publication({ id: 'new', state: 'published', publishedAt: 200 }),
                publication({ id: 'gone', state: 'cancelled' }),
            ],
            now
        )
        expect(groups.published.map(item => item.id)).toEqual(['new', 'old'])
        expect(groups.days).toHaveLength(0)
    })
})

describe('groupByDay and buildMonthGrid', () => {
    it('groups scheduled work by local day', () => {
        const morning = new Date(2026, 11, 12, 9).getTime()
        const evening = new Date(2026, 11, 12, 18).getTime()
        const groups = groupByDay([
            publication({ id: 'b', scheduledAt: evening }),
            publication({ id: 'a', scheduledAt: morning }),
            publication({ id: 'unscheduled', scheduledAt: null }),
        ])
        expect([...groups.keys()]).toEqual(['2026-12-12'])
        expect(groups.get('2026-12-12')?.map(item => item.id)).toEqual(['a', 'b'])
        expect(dayKey(morning)).toBe('2026-12-12')
    })
    it('builds a Monday-first grid that covers the month', () => {
        const cells = buildMonthGrid(2026, 11)
        expect(cells).toHaveLength(42)
        expect(cells[0]?.key).toBe('2026-11-30')
        expect(cells.filter(cell => cell.inMonth)).toHaveLength(31)
    })
    it('groups by project-zone day across the UTC midnight line', () => {
        const earlyUtc = Date.UTC(2026, 0, 1, 4, 30)
        const groups = groupByDay(
            [publication({ id: 'early', scheduledAt: earlyUtc })],
            'America/New_York'
        )
        expect([...groups.keys()]).toEqual(['2025-12-31'])
        expect(dayKey(earlyUtc, 'America/New_York')).toBe('2025-12-31')
        expect(dayKey(earlyUtc, 'UTC')).toBe('2026-01-01')
    })
    it('builds the month grid in the project zone', () => {
        const cells = buildMonthGrid(2026, 0, 'America/New_York')
        expect(cells).toHaveLength(42)
        expect(cells[0]).toMatchObject({ key: '2025-12-29', day: 29, inMonth: false })
        expect(cells.filter(cell => cell.inMonth)).toHaveLength(31)
        expect(cells.find(cell => cell.key === '2026-01-01')?.day).toBe(1)
    })
})

describe('mergePage', () => {
    it('appends only the rows the first page does not already show', () => {
        const base = {
            publications: [{ id: 'a' }, { id: 'b' }],
            nextCursor: 'cursor-1',
        }
        const next = {
            publications: [{ id: 'b' }, { id: 'c' }],
            nextCursor: null,
        }
        expect(mergePage(base, next)).toEqual({
            publications: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
            nextCursor: null,
        })
    })

    it('keeps the newer cursor even when every row is already shown', () => {
        const base = { publications: [{ id: 'a' }], nextCursor: 'cursor-1' }
        const next = { publications: [{ id: 'a' }], nextCursor: 'cursor-2' }
        expect(mergePage(base, next)).toEqual({
            publications: [{ id: 'a' }],
            nextCursor: 'cursor-2',
        })
    })
})
