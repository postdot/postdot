import { describe, expect, it } from 'bun:test'

import {
    channelUse,
    choiceItems,
    formerTimes,
    selectionOf,
    shiftLabel,
    tagUse,
    wishAfterTap,
} from './plan-selection'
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

    it('keeps the posts of the month that was left, and the newest reading of each', () => {
        const before = [item('a', { postId: 'january' }), item('b', { scheduledAt: 1 })]
        const kept = choiceItems(before, [item('b', { scheduledAt: 2 })])
        expect(kept.map(({ id, scheduledAt }) => [id, scheduledAt])).toEqual([
            ['a', 1_000],
            ['b', 2],
        ])
    })

    it('does not count a channel a post was taken off', () => {
        const items = [
            item('a', { channelId: 'blog' }),
            item('b', { channelId: 'forum', state: 'cancelled' }),
            item('c', { postId: 'other', channelId: 'forum' }),
        ]
        expect(channelUse(items, ['post'], 'blog')).toBe('all')
        expect(channelUse(items, ['post'], 'forum')).toBe('none')
        expect(channelUse(items, ['post', 'other'], 'forum')).toBe('some')
    })

    it('always lets a channel go back to how it was', () => {
        for (const [use, taps] of [
            ['none', ['add', undefined]],
            ['all', ['remove', undefined]],
            ['some', ['add', 'remove', undefined]],
        ] as const) {
            let wishes = {}
            const seen = taps.map(() => {
                wishes = wishAfterTap(wishes, 'blog', use)
                return (wishes as Record<string, 'add' | 'remove' | undefined>)['blog']
            })
            expect<unknown>(seen).toEqual(taps)
        }
    })
})
