import { describe, expect, it } from 'bun:test'

import { rowsByPost } from './post-rows'
import type { QueueGroups, QueuePublication } from './queue'
import {
    filterGroups,
    flattenQueue,
    flattenSortedQueue,
    groupQueueForView,
    queueFilterCounts,
    queueRowType,
    scheduledCount,
    type QueueRow,
} from './queue-feed'

function publication(overrides: Partial<QueuePublication> = {}): QueuePublication {
    return {
        id: 'pub-1',
        postId: `post-${overrides.id ?? 'pub-1'}`,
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

const groups: QueueGroups = {
    attention: [publication({ id: 'failed-1', state: 'failed' })],
    days: [
        {
            dayKey: '2026-12-16',
            items: [publication({ id: 'soon-1' }), publication({ id: 'soon-2' })],
        },
        { dayKey: '2026-12-17', items: [publication({ id: 'soon-3' })] },
    ],
    planned: [publication({ id: 'planned-1', state: 'planned' })],
    drafts: [publication({ id: 'draft-1', state: 'draft' })],
    published: [publication({ id: 'pub-1', state: 'published' })],
    cancelled: [publication({ id: 'gone-1', state: 'cancelled' })],
}

describe('queueFilterCounts', () => {
    it('counts scheduled work across every day group, never planned work', () => {
        expect(queueFilterCounts(groups)).toEqual({
            all: 7,
            scheduled: 3,
            planned: 1,
            drafts: 1,
            attention: 1,
            published: 1,
            cancelled: 1,
        })
        expect(scheduledCount(groups)).toBe(3)
    })

    it('counts each channel row separately in channels view', () => {
        const shared: QueueGroups = {
            ...groups,
            days: [
                {
                    dayKey: '2026-12-16',
                    items: [
                        publication({ id: 'x', postId: 'p' }),
                        publication({ id: 'linkedin', postId: 'p' }),
                    ],
                },
            ],
        }
        expect(queueFilterCounts(shared, 'posts').scheduled).toBe(1)
        expect(queueFilterCounts(shared, 'channels').scheduled).toBe(2)
    })

    it('reports zero for an empty queue', () => {
        expect(
            queueFilterCounts({
                attention: [],
                days: [],
                planned: [],
                drafts: [],
                published: [],
                cancelled: [],
            })
        ).toEqual({
            all: 0,
            scheduled: 0,
            planned: 0,
            drafts: 0,
            attention: 0,
            published: 0,
            cancelled: 0,
        })
    })
})

describe('filterGroups', () => {
    it('keeps only day-grouped work for the scheduled chip', () => {
        const filtered = filterGroups(groups, 'scheduled')
        expect(filtered.days.flatMap(day => day.items).map(item => item.id)).toEqual([
            'soon-1',
            'soon-2',
            'soon-3',
        ])
        expect(filtered.attention).toHaveLength(0)
        expect(filtered.planned).toHaveLength(0)
        expect(filtered.drafts).toHaveLength(0)
        expect(filtered.published).toHaveLength(0)
    })

    it('keeps only planned work for the planned chip', () => {
        const filtered = filterGroups(groups, 'planned')
        expect(filtered.planned.map(item => item.id)).toEqual(['planned-1'])
        expect(filtered.attention).toHaveLength(0)
        expect(filtered.days).toHaveLength(0)
        expect(filtered.drafts).toHaveLength(0)
    })

    it('keeps only undated work for the drafts chip', () => {
        const filtered = filterGroups(groups, 'drafts')
        expect(filtered.drafts.map(item => item.id)).toEqual(['draft-1'])
        expect(filtered.days).toHaveLength(0)
    })

    it('keeps only attention work for the needs attention chip', () => {
        const filtered = filterGroups(groups, 'attention')
        expect(filtered.attention.map(item => item.id)).toEqual(['failed-1'])
        expect(filtered.days).toHaveLength(0)
    })

    it('keeps only published work for the published tab', () => {
        const filtered = filterGroups(groups, 'published')
        expect(filtered.published.map(item => item.id)).toEqual(['pub-1'])
        expect(filtered.days).toHaveLength(0)
        expect(filtered.attention).toHaveLength(0)
    })

    it('keeps cancelled work in its own tab, never in the whole queue', () => {
        expect(filterGroups(groups, 'all')).toEqual({ ...groups, cancelled: [] })
        expect(filterGroups(groups, 'cancelled').cancelled.map(item => item.id)).toEqual(['gone-1'])
    })
})

describe('flattenQueue', () => {
    it('orders attention, then each day heading, then undated and published work', () => {
        const rows = flattenQueue(groups, 'all')
        expect(rows.map(row => row.key)).toEqual([
            'header:attention',
            'post:post-failed-1:failed-1',
            'header:day:2026-12-16',
            'post:post-soon-1:soon-1',
            'post:post-soon-2:soon-2',
            'header:day:2026-12-17',
            'post:post-soon-3:soon-3',
            'header:planned',
            'post:post-planned-1:planned-1',
            'header:drafts',
            'post:post-draft-1:draft-1',
            'header:published',
            'post:post-pub-1:pub-1',
        ])
        expect(rows[2]).toEqual({
            kind: 'header',
            key: 'header:day:2026-12-16',
            section: 'day',
            dayKey: '2026-12-16',
        })
    })

    it('shows a post once on its day, and counts it once', () => {
        const shared: QueueGroups = {
            ...groups,
            days: [
                {
                    dayKey: '2026-12-16',
                    items: [
                        publication({ id: 'x', postId: 'p' }),
                        publication({ id: 'linkedin', postId: 'p' }),
                    ],
                },
            ],
        }
        const posts = flattenQueue(shared, 'scheduled').flatMap(row =>
            row.kind === 'post' ? [row.post.publications.map(item => item.id)] : []
        )
        expect(posts).toEqual([['x', 'linkedin']])
        expect(queueFilterCounts(shared).scheduled).toBe(1)

        const channels = flattenQueue(shared, 'scheduled', 'channels').flatMap(row =>
            row.kind === 'post' ? [row.post.publications.map(item => item.id)] : []
        )
        expect(channels).toEqual([['x'], ['linkedin']])
    })

    it('keeps every channel of a post under its most urgent state, even across days', () => {
        const items = [
            publication({ id: 'later', postId: 'p', scheduledAt: 90_000_000 }),
            publication({ id: 'first', postId: 'p', scheduledAt: 2000 }),
            publication({ id: 'problem', postId: 'p', state: 'failed' }),
        ]
        const grouped = groupQueueForView(items, 1000, 'UTC', 'posts')
        const separate = groupQueueForView(items, 1000, 'UTC', 'channels')
        expect(queueFilterCounts(separate, 'channels')).toMatchObject({ all: 3, scheduled: 2 })
        expect(queueFilterCounts(grouped)).toMatchObject({ all: 1, scheduled: 0, attention: 1 })
        for (const rows of [
            flattenQueue(grouped, 'attention'),
            flattenSortedQueue(items, 'attention', 'posts', 1000),
        ]) {
            const posts = rows.flatMap(row => (row.kind === 'post' ? [row.post] : []))
            expect(posts).toHaveLength(1)
            expect(posts[0]?.lead.id).toBe('problem')
            expect(posts[0]?.publications).toHaveLength(3)
        }
        expect(flattenSortedQueue(items, 'scheduled', 'channels', 1000)).toHaveLength(2)
    })

    it('preserves explicit server sort order without day headers', () => {
        const items = [
            publication({ id: 'newer', postId: 'p2', state: 'scheduled', scheduledAt: 2000 }),
            publication({ id: 'older', postId: 'p1', state: 'draft', scheduledAt: null }),
            publication({ id: 'gone', postId: 'p3', state: 'cancelled', scheduledAt: 3000 }),
        ]
        const rows = flattenSortedQueue(items, 'all', 'posts', 1000)
        expect(rows.every(row => row.kind === 'post')).toBe(true)
        expect(rows.map(row => (row.kind === 'post' ? row.post.lead.id : ''))).toEqual([
            'newer',
            'older',
        ])

        const draftsOnly = flattenSortedQueue(items, 'drafts', 'channels', 1000)
        expect(draftsOnly.map(row => (row.kind === 'post' ? row.post.lead.id : ''))).toEqual([
            'older',
        ])
    })

    it('emits no header for a section the filter hides', () => {
        const rows = flattenQueue(groups, 'drafts')
        expect(rows.map(row => row.key)).toEqual(['header:drafts', 'post:post-draft-1:draft-1'])
    })

    it('emits no rows at all when the filtered view is empty', () => {
        const empty: QueueGroups = {
            attention: [],
            days: [],
            planned: [],
            drafts: [],
            published: [],
            cancelled: [],
        }
        expect(flattenQueue(empty, 'all')).toEqual([])
        expect(
            flattenQueue(groups, 'attention').some(row => row.key.startsWith('header:day'))
        ).toBe(false)
    })
})

describe('queueRowType', () => {
    const dayHeader: QueueRow = {
        kind: 'header',
        key: 'header:day:2026-12-16',
        section: 'day',
        dayKey: '2026-12-16',
    }
    const plain: QueueRow = {
        kind: 'post',
        key: 'post',
        section: 'day',
        post: rowsByPost([publication({ id: 'plain' })])[0]!,
    }
    const withMedia: QueueRow = {
        kind: 'post',
        key: 'post',
        section: 'day',
        post: rowsByPost([
            publication({ id: 'media', mediaCount: 2, mediaAssetIds: ['a', 'b'] }),
        ])[0]!,
    }
    const hasThumbnail = (item: QueuePublication) => item.mediaAssetIds.length > 0

    it('pools headers separately from cards', () => {
        expect(queueRowType(dayHeader, hasThumbnail)).toBe('header')
    })

    it('pools media cards separately from plain cards', () => {
        expect(queueRowType(plain, hasThumbnail)).toBe('post')
        expect(queueRowType(withMedia, hasThumbnail)).toBe('post-media')
    })
})
