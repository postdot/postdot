import { describe, expect, test } from 'bun:test'

import { historyParts, messageWith, type Conversation } from './assistant-chat'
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
