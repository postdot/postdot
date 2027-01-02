import { describe, expect, test } from 'bun:test'

import type { DotLine } from '@postdot/core/bot-conversation'

import { estimateLineHeight, mergeRanges, prefixOffsets, windowRange } from './dot-line-window'

const line = (over: Partial<DotLine> = {}): DotLine => ({
    id: 1,
    kind: 'said',
    author: 'dot',
    text: 'Bonjour.',
    cause: null,
    projectId: null,
    cardId: null,
    saidAt: 0,
    ...over,
})

describe('the window of a long conversation', () => {
    test('a taller line is guessed taller than a short one, and a day heading adds its place', () => {
        expect(estimateLineHeight(line({ text: 'a'.repeat(300) }), false)).toBeGreaterThan(
            estimateLineHeight(line(), false)
        )
        expect(estimateLineHeight(line(), true)).toBeGreaterThan(estimateLineHeight(line(), false))
        expect(estimateLineHeight(line({ kind: 'card' }), false)).toBeGreaterThan(
            estimateLineHeight(line({ kind: 'did', text: 'show_post_preview' }), false)
        )
    })

    test('the window covers what is on screen plus the overscan, and no line twice', () => {
        const heights = Array.from({ length: 100 }, () => 50)
        const offsets = prefixOffsets(heights)
        expect(offsets[3]).toBe(150)
        const range = windowRange(offsets, heights, 1000, 800, 200)
        // From 800 to 2000: lines 16 to 39.
        expect(range).toEqual({ start: 16, end: 40 })
        expect(windowRange(offsets, heights, 0, 800, 200)).toEqual({ start: 0, end: 20 })
        expect(windowRange(offsets, heights, 99999, 800, 200)).toEqual({ start: 99, end: 100 })
    })

    test('ranges that touch join, ranges apart stay apart', () => {
        expect(
            mergeRanges([
                { start: 10, end: 12 },
                { start: 0, end: 5 },
                { start: 5, end: 10 },
                { start: 20, end: 21 },
            ])
        ).toEqual([
            { start: 0, end: 12 },
            { start: 20, end: 21 },
        ])
    })
})
