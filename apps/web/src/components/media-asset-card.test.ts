import { describe, expect, test } from 'bun:test'

import { splitFilenameForMiddleTruncation } from './media-asset-card'

/* RC-080 pass 2: two files sharing a long prefix must stay distinguishable in the
   media picker. The split keeps the distinguishing end visible at any width. */

describe('splitFilenameForMiddleTruncation', () => {
    test('head and tail rejoin into the original name', () => {
        for (const name of [
            'field-notes-cover-morning.png',
            'field-notes-cover-evening.png',
            'a.png',
            'ab',
            '',
        ]) {
            const { head, tail } = splitFilenameForMiddleTruncation(name)
            expect(head + tail).toBe(name)
        }
    })

    test('the tail keeps the extension and the distinguishing suffix', () => {
        const morning = splitFilenameForMiddleTruncation('field-notes-cover-morning.png')
        const evening = splitFilenameForMiddleTruncation('field-notes-cover-evening.png')
        expect(morning.tail.endsWith('.png')).toBe(true)
        expect(evening.tail.endsWith('.png')).toBe(true)
        // The two names share their head prefix; their tails differ.
        expect(morning.tail).not.toBe(evening.tail)
        expect(morning.head).toBe(evening.head)
    })

    test('the tail is bounded so the head keeps room to truncate', () => {
        const { head, tail } = splitFilenameForMiddleTruncation(
            'a-very-long-shared-prefix-that-goes-on-and-on-final.png'
        )
        expect(tail.length).toBeLessThanOrEqual(16)
        expect(head.length).toBeGreaterThan(0)
    })
})
