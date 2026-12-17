import { describe, expect, it } from 'bun:test'

import { countMastodonCharacters, foldMastodonText } from './text'

describe("Mastodon's own character counting", () => {
    it('counts a link as 23 characters whatever its length', () => {
        const long = `https://example.social/${'a'.repeat(200)}`
        expect(countMastodonCharacters(long)).toBe(23)
        expect(countMastodonCharacters(`Read ${long} now`)).toBe(5 + 23 + 4)
        expect(countMastodonCharacters('https://a.social/x https://b.social/y')).toBe(23 + 1 + 23)
    })

    it('counts everything else one per character, including CJK and Arabic', () => {
        expect(countMastodonCharacters('日本語')).toBe(3)
        expect(countMastodonCharacters('مرحبا')).toBe(5)
        expect(countMastodonCharacters('👨‍👩‍👧‍👦')).toBe(1)
    })

    it('folds at the limit the server advertises', () => {
        expect(foldMastodonText('a'.repeat(500)).folded).toBe(false)
        expect(foldMastodonText('a'.repeat(501)).folded).toBe(true)
        // A server with a larger limit shows the whole post.
        expect(foldMastodonText('a'.repeat(501), 1_000).folded).toBe(false)
        expect(foldMastodonText('a'.repeat(120), 100).shown).toBe('a'.repeat(100))
    })

    it('keeps a long link inside a post whose characters still fit', () => {
        const long = `https://example.social/${'a'.repeat(1_500)}`
        expect(foldMastodonText(`Links ${long} count as 23`).folded).toBe(false)
    })
})
