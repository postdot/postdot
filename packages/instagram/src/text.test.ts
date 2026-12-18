import { describe, expect, it } from 'bun:test'

import { countGraphemes } from '@postdot/core'

import { INSTAGRAM_CAPTION_FOLD_GRAPHEMES, foldInstagramCaption } from './text'

describe('Instagram caption folding', () => {
    it('folds a caption where the feed hides the rest', () => {
        const folded = foldInstagramCaption('a'.repeat(200))
        expect(folded.shown).toBe('a'.repeat(INSTAGRAM_CAPTION_FOLD_GRAPHEMES))
        expect(folded).toMatchObject({ folded: true, limit: 2_200 })
    })

    it('keeps a short caption open', () => {
        expect(foldInstagramCaption('Fresh coffee ☕').folded).toBe(false)
    })

    it('cuts between characters, not through them', () => {
        const folded = foldInstagramCaption('👨‍👩‍👧‍👦'.repeat(200))
        expect(countGraphemes(folded.shown)).toBe(INSTAGRAM_CAPTION_FOLD_GRAPHEMES)
    })
})
