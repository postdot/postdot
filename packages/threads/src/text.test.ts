import { describe, expect, it } from 'bun:test'

import { countGraphemes } from '@postdot/core'

import { foldThreadsText } from './text'

describe('Threads text folding', () => {
    it('shows a post inside the 500 limit in full', () => {
        expect(foldThreadsText('a'.repeat(500)).folded).toBe(false)
    })

    it('cuts a longer text at the limit, on a grapheme boundary', () => {
        const folded = foldThreadsText('👨‍👩‍👧‍👦'.repeat(501))
        expect(folded.folded).toBe(true)
        expect(countGraphemes(folded.shown)).toBe(500)
        expect(folded).toMatchObject({ limit: 500, unit: 'graphemes' })
    })
})
