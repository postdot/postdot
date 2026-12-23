import { describe, expect, test } from 'bun:test'

import { daysOfWeek, homeSections, rowsByPost } from './post-rows'
import type { QueuePublication } from './queue'

const NOW = 1_000_000

function publication(id: string, over: Partial<QueuePublication> = {}): QueuePublication {
    return {
        id,
        postId: id.split('-')[0]!,
        channelId: `channel-${id}`,
        state: 'scheduled',
        deliveryMode: 'automatic',
        scheduledAt: NOW + 5_000,
        publishedAt: null,
        draftReviewState: 'ready',
        ...over,
    } as QueuePublication
}

describe('posts in a list', () => {
    test('a post on three channels is one row, at the time of the first', () => {
        const rows = rowsByPost([
            publication('a-1', { scheduledAt: 300 }),
            publication('b-1', { scheduledAt: 200 }),
            publication('a-2', { scheduledAt: 100 }),
        ])
        expect(rows.map(row => [row.postId, row.publications.length, row.time])).toEqual([
            ['a', 2, 100],
            ['b', 1, 200],
        ])
    })

    test('what waits for a person is shown once, and not again below', () => {
        const due = publication('a-1', { deliveryMode: 'manual', scheduledAt: NOW - 1 })
        const sections = homeSections(
            {
                troubled: [publication('b-1', { state: 'failed' })],
                late: [due],
                next: [due, publication('c-1')],
                drafts: [publication('d-1', { state: 'draft', scheduledAt: null })],
                week: [],
            },
            NOW
        )
        expect(sections.attention.map(row => row.postId)).toEqual(['b', 'a'])
        expect(sections.next.map(row => row.postId)).toEqual(['c'])
        expect(sections.drafts.map(row => row.postId)).toEqual(['d'])
    })

    test('a day counts posts, not channels', () => {
        const days = daysOfWeek(
            [
                publication('a-1'),
                publication('a-2'),
                publication('b-1', { state: 'published', publishedAt: 5 }),
                publication('c-1', { state: 'cancelled' }),
            ],
            time => (time === 5 ? 'past' : 'next')
        )
        expect(days.get('next')?.posts).toBe(1)
        expect(days.get('next')?.publications).toHaveLength(2)
        expect(days.get('past')?.posts).toBe(1)
    })
})
