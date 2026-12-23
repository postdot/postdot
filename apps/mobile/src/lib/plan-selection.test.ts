import { describe, expect, it } from 'bun:test'

import { formerTimes, selectionOf, shiftLabel, tagUse } from './plan-selection'
import type { QueuePublication } from './queue'

const item = (id: string, change: Partial<QueuePublication> = {}) =>
    ({
        id,
        postId: 'post',
        state: 'scheduled',
        scheduledAt: 1_000,
        tagIds: [],
        ...change,
    }) as unknown as QueuePublication

describe('a selection in the plan', () => {
    it('acts on every channel of a post that still waits, and on no other', () => {
        const items = [
            item('a'),
            item('b', { state: 'planned' }),
            item('c', { state: 'published' }),
            item('d', { state: 'draft', scheduledAt: null }),
            item('e', { postId: 'other' }),
        ]
        const selection = selectionOf(items, new Set(['post']))
        expect(selection.postIds).toEqual(['post'])
        expect(selection.waiting.map(({ id }) => id)).toEqual(['a', 'b'])
    })

    it('offers to go back only to times still ahead', () => {
        const items = [item('a', { scheduledAt: 50 }), item('b', { scheduledAt: 90 })]
        expect(formerTimes(items, 10)).toEqual({ a: 50, b: 90 })
        expect(formerTimes(items, 60)).toBeNull()
    })

    it('reads a tag over posts, not over their channels', () => {
        const items = [
            item('a', { tagIds: ['news'] }),
            item('b', { tagIds: [] }),
            item('c', { postId: 'other' }),
        ]
        expect(tagUse(items, ['post'], 'news')).toBe('all')
        expect(tagUse(items, ['post', 'other'], 'news')).toBe('some')
        expect(tagUse(items, ['other'], 'news')).toBe('none')
    })

    it('always says how far posts move', () => {
        for (const locale of ['en', 'fr', 'ar', 'fa', 'ja'])
            expect(shiftLabel({ amount: 1, unit: 'days' }, locale)).toMatch(/\p{N}/u)
    })
})
