import { describe, expect, it } from 'bun:test'

import { countGraphemes } from '@postdot/core'

import {
    LINKEDIN_FEED_FOLD_GRAPHEMES,
    LINKEDIN_MAX_COMMENTARY_LENGTH,
    countLinkedInText,
    foldLinkedInText,
} from './text'

describe('LinkedIn commentary folding', () => {
    it('folds where the feed hides the rest, well before the limit', () => {
        expect(LINKEDIN_FEED_FOLD_GRAPHEMES).toBeLessThan(LINKEDIN_MAX_COMMENTARY_LENGTH)

        const folded = foldLinkedInText('a'.repeat(300))
        expect(folded.shown).toBe('a'.repeat(LINKEDIN_FEED_FOLD_GRAPHEMES))
        expect(folded).toMatchObject({ folded: true, limit: 3_000 })
    })

    it('leaves a short post open', () => {
        expect(foldLinkedInText('Short update').folded).toBe(false)
    })

    it('never cuts inside an emoji or an Arabic word', () => {
        const emoji = foldLinkedInText('👨‍👩‍👧‍👦'.repeat(300))
        expect(countGraphemes(emoji.shown)).toBe(LINKEDIN_FEED_FOLD_GRAPHEMES)
        expect(emoji.shown.endsWith('👩‍👧‍👦')).toBe(true)

        const arabic = foldLinkedInText('مرحبا '.repeat(100))
        expect(arabic.folded).toBe(true)
        expect(countGraphemes(arabic.shown)).toBe(210)
        expect(countLinkedInText(arabic.shown)).toBe(210)
    })
})
