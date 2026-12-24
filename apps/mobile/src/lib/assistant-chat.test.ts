import { describe, expect, test } from 'bun:test'

import {
    draftWithMentions,
    editedAt,
    historyParts,
    mentionParts,
    mentionQuery,
    messageWith,
    withMention,
    type Conversation,
} from './assistant-chat'
import { parseConversationFrame } from './assistant-events'

describe('the private conversations', () => {
    test('are listed pinned first, then by day', () => {
        const now = new Date(2026, 11, 24, 9)
        const at = (id: string, daysAgo: number, pinned = 0): Conversation => ({
            id,
            title: id,
            model: 'm',
            updatedAt: now.getTime() - daysAgo * 86_400_000,
            pinned,
            pending: 0,
        })
        const parts = historyParts([at('a', 0), at('b', 1), at('c', 30), at('d', 40, 1)], now)
        expect(parts.map(([part, items]) => [part, items.map(({ id }) => id)])).toEqual([
            ['pinned', ['d']],
            ['today', ['a']],
            ['week', ['b']],
            ['older', ['c']],
        ])
    })

    test('carry what is attached as references', () => {
        const picture = { kind: 'media', projectId: 'p1', id: 'a1', title: 'tide.jpg' } as const
        expect(messageWith([picture], ' Write about it ')).toBe(
            '@[tide.jpg](media:p1:a1)\nWrite about it'
        )
        expect(messageWith([], 'Hello')).toBe('Hello')
    })

    test('are read frame by frame, past heartbeats and damage', () => {
        expect(parseConversationFrame('event: frame\ndata: {"running":true}')).toEqual({
            running: true,
        })
        expect(parseConversationFrame(': heartbeat')).toBeNull()
        expect(parseConversationFrame('event: frame\ndata: {')).toBeNull()
    })
})

describe('a mention', () => {
    const plan = { kind: 'post', projectId: 'p1', id: 'a', title: 'Launch' } as const
    const longer = { kind: 'post', projectId: 'p1', id: 'b', title: 'Launch  plan' } as const

    test('is looked for after an @ that begins a word, up to the cursor', () => {
        expect(mentionQuery('Compare @lau', 12)).toBe('lau')
        expect(mentionQuery('@', 1)).toBe('')
        expect(mentionQuery('Compare @lau with', 12)).toBe('lau')
        expect(mentionQuery('me@example', 10)).toBeNull()
        expect(mentionQuery('Compare it', 10)).toBeNull()
        // A name that was chosen is followed by a space: the search is over.
        expect(mentionQuery('@ ', 2)).toBeNull()
    })

    test('follows the cursor by the words, wherever they are written', () => {
        expect(editedAt('Rename ', 'Rename @')).toBe(8)
        expect(editedAt('Rename  now', 'Rename @ now')).toBe(8)
        expect(editedAt('aa', 'aaa')).toBe(3)
        expect(editedAt('Rename @lau', 'Rename @la')).toBe(10)
        expect(editedAt('', 'Schedule a post: ')).toBe(17)
    })

    test('takes the place of what was typed and leaves the cursor after it', () => {
        const { draft, cursor } = withMention('Compare @lau with the last', 12, plan)
        expect(draft).toBe('Compare @Launch with the last')
        expect(draft.slice(0, cursor)).toBe('Compare @Launch ')
    })

    test('is sent as a reference, the longer name first', () => {
        const draft = '@Launch plan or @Launch?'
        expect(mentionParts(draft, [plan, longer]).map(({ reference }) => reference?.id)).toEqual([
            'b',
            undefined,
            'a',
            undefined,
        ])
        expect(draftWithMentions(draft, [plan, longer])).toBe(
            '@[Launch plan](post:p1:b) or @[Launch](post:p1:a)?'
        )
    })

    test('whose name was changed is plain words again', () => {
        expect(draftWithMentions('Read @Laugh now', [plan])).toBe('Read @Laugh now')
    })
})
