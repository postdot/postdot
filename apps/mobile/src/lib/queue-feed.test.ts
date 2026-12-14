import { describe, expect, it } from 'bun:test'

import type { QueueGroups, QueuePublication } from './queue'
import {
    filterGroups,
    flattenQueue,
    queueFilterCounts,
    queueRowType,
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
        ...overrides,
    }
}

const groups: QueueGroups = {
    attention: [publication({ id: 'failed-1', state: 'failed' })],
    upcoming: [publication({ id: 'soon-1' }), publication({ id: 'soon-2' })],
    drafts: [publication({ id: 'draft-1', state: 'draft' })],
    published: [publication({ id: 'pub-1', state: 'published' })],
}

describe('queueFilterCounts', () => {
    it('counts every chip from the same groups the list renders', () => {
        expect(queueFilterCounts(groups)).toEqual({
            all: 5,
            scheduled: 2,
            drafts: 1,
            attention: 1,
        })
    })

    it('reports zero for an empty queue', () => {
        expect(
            queueFilterCounts({ attention: [], upcoming: [], drafts: [], published: [] })
        ).toEqual({ all: 0, scheduled: 0, drafts: 0, attention: 0 })
    })
})

describe('filterGroups', () => {
    it('keeps only scheduled work for the scheduled chip', () => {
        const filtered = filterGroups(groups, 'scheduled')
        expect(filtered.upcoming.map(item => item.id)).toEqual(['soon-1', 'soon-2'])
        expect(filtered.attention).toHaveLength(0)
        expect(filtered.drafts).toHaveLength(0)
        expect(filtered.published).toHaveLength(0)
    })

    it('keeps only drafts for the drafts chip', () => {
        const filtered = filterGroups(groups, 'drafts')
        expect(filtered.drafts.map(item => item.id)).toEqual(['draft-1'])
        expect(filtered.upcoming).toHaveLength(0)
    })

    it('keeps only attention work for the needs attention chip', () => {
        const filtered = filterGroups(groups, 'attention')
        expect(filtered.attention.map(item => item.id)).toEqual(['failed-1'])
        expect(filtered.published).toHaveLength(0)
    })

    it('returns every section for the all chip', () => {
        expect(filterGroups(groups, 'all')).toBe(groups)
    })
})

describe('flattenQueue', () => {
    it('flattens sections into header and item rows in queue order', () => {
        const rows = flattenQueue(groups, 'all')
        expect(rows.map(row => row.key)).toEqual([
            'header:attention',
            'publication:failed-1',
            'header:upcoming',
            'publication:soon-1',
            'publication:soon-2',
            'header:drafts',
            'publication:draft-1',
            'header:published',
            'publication:pub-1',
        ])
        expect(rows[0]).toEqual({ kind: 'header', key: 'header:attention', section: 'attention' })
        expect(rows[1]?.kind).toBe('item')
    })

    it('emits no header for a section the filter hides', () => {
        const rows = flattenQueue(groups, 'drafts')
        expect(rows.map(row => row.key)).toEqual(['header:drafts', 'publication:draft-1'])
    })

    it('emits no rows at all when the filtered view is empty', () => {
        const empty: QueueGroups = { attention: [], upcoming: [], drafts: [], published: [] }
        expect(flattenQueue(empty, 'all')).toEqual([])
        expect(flattenQueue(groups, 'attention').some(row => row.key === 'header:upcoming')).toBe(
            false
        )
    })
})

describe('queueRowType', () => {
    const header: QueueRow = { kind: 'header', key: 'header:upcoming', section: 'upcoming' }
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
        expect(queueRowType(header, hasThumbnail)).toBe('header')
    })

    it('pools media cards separately from plain cards', () => {
        expect(queueRowType(plain, hasThumbnail)).toBe('item')
        expect(queueRowType(withMedia, hasThumbnail)).toBe('item-media')
    })
})
