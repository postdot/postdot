import { describe, expect, it } from 'bun:test'

import type { QueueGroups, QueuePublication } from './queue'
import {
    filterGroups,
    flattenQueue,
    overviewCounts,
    queueFilterCounts,
    queueRowType,
    scheduledCount,
    type QueueRow,
} from './queue-feed'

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
}

describe('queueFilterCounts', () => {
    it('counts scheduled work across every day group, never planned work', () => {
        expect(queueFilterCounts(groups)).toEqual({
            all: 7,
            scheduled: 3,
            planned: 1,
            drafts: 1,
            attention: 1,
        })
        expect(scheduledCount(groups)).toBe(3)
    })

    it('reports zero for an empty queue', () => {
        expect(
            queueFilterCounts({ attention: [], days: [], planned: [], drafts: [], published: [] })
        ).toEqual({
            all: 0,
            scheduled: 0,
            planned: 0,
            drafts: 0,
            attention: 0,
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

    it('returns every section for the all chip', () => {
        expect(filterGroups(groups, 'all')).toBe(groups)
    })
})

describe('flattenQueue', () => {
    it('orders attention, then each day heading, then undated and published work', () => {
        const rows = flattenQueue(groups, 'all')
        expect(rows.map(row => row.key)).toEqual([
            'header:attention',
            'publication:failed-1',
            'header:day:2026-12-16',
            'publication:soon-1',
            'publication:soon-2',
            'header:day:2026-12-17',
            'publication:soon-3',
            'header:planned',
            'publication:planned-1',
            'header:drafts',
            'publication:draft-1',
            'header:published',
            'publication:pub-1',
        ])
        expect(rows[2]).toEqual({
            kind: 'header',
            key: 'header:day:2026-12-16',
            section: 'day',
            dayKey: '2026-12-16',
        })
    })

    it('emits no header for a section the filter hides', () => {
        const rows = flattenQueue(groups, 'drafts')
        expect(rows.map(row => row.key)).toEqual(['header:drafts', 'publication:draft-1'])
    })

    it('emits no rows at all when the filtered view is empty', () => {
        const empty: QueueGroups = {
            attention: [],
            days: [],
            planned: [],
            drafts: [],
            published: [],
        }
        expect(flattenQueue(empty, 'all')).toEqual([])
        expect(
            flattenQueue(groups, 'attention').some(row => row.key.startsWith('header:day'))
        ).toBe(false)
    })
})

describe('overviewCounts', () => {
    it('counts scheduled, to-confirm and failed work from the groups', () => {
        expect(overviewCounts(groups)).toEqual({ scheduled: 3, planned: 1, failed: 1 })
    })

    it('counts only failed work as failed, not every attention row', () => {
        const mixed: QueueGroups = {
            ...groups,
            attention: [
                publication({ id: 'failed-1', state: 'failed' }),
                publication({ id: 'due-1', state: 'ready' }),
            ],
        }
        expect(overviewCounts(mixed).failed).toBe(1)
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
        kind: 'item',
        key: 'publication:plain',
        item: publication({ id: 'plain' }),
    }
    const withMedia: QueueRow = {
        kind: 'item',
        key: 'publication:media',
        item: publication({ id: 'media', mediaCount: 2, mediaAssetIds: ['a', 'b'] }),
    }
    const hasThumbnail = (item: QueuePublication) => item.mediaAssetIds.length > 0

    it('pools headers separately from cards', () => {
        expect(queueRowType(dayHeader, hasThumbnail)).toBe('header')
    })

    it('pools media cards separately from plain cards', () => {
        expect(queueRowType(plain, hasThumbnail)).toBe('item')
        expect(queueRowType(withMedia, hasThumbnail)).toBe('item-media')
    })
})
