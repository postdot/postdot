import { describe, expect, it } from 'bun:test'

import { countGraphemes } from '@postdot/core'

import { foldBlueskyText } from './text'

describe('Bluesky text counting and folding', () => {
    it('counts characters the way Bluesky does, one per grapheme', () => {
        expect(countGraphemes('👨‍👩‍👧‍👦')).toBe(1)
        expect(countGraphemes('مرحبا')).toBe(5)
        expect(countGraphemes('日本語')).toBe(3)
    })

    it('shows a post that fits its 300 graphemes as it is', () => {
        expect(foldBlueskyText('日'.repeat(300)).folded).toBe(false)
        expect(foldBlueskyText('👨‍👩‍👧‍👦'.repeat(300)).folded).toBe(false)
    })

    it('cuts a longer post on a grapheme boundary', () => {
        const folded = foldBlueskyText(`${'a'.repeat(299)}👨‍👩‍👧‍👦${'b'.repeat(5)}`)
        expect(folded.folded).toBe(true)
        expect(folded.shown).toBe(`a${'a'.repeat(298)}👨‍👩‍👧‍👦`)
        expect(countGraphemes(folded.shown)).toBe(300)
    })
})
