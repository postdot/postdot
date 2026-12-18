import { describe, expect, it } from 'bun:test'

import { insertSignatureAtSelection } from './signatures'

describe('insertSignatureAtSelection', () => {
    it('inserts at the caret after a line break mid-text', () => {
        expect(
            insertSignatureAtSelection('Hello world', '#news', { start: 5, end: 5 }, undefined)
        ).toEqual({ text: 'Hello\n#news world', caret: 11 })
    })

    it('adds no break at a line start or in empty text', () => {
        expect(insertSignatureAtSelection('', '#news', { start: 0, end: 0 }, undefined)).toEqual({
            text: '#news',
            caret: 5,
        })
        expect(
            insertSignatureAtSelection('Hello\n', '#news', { start: 6, end: 6 }, undefined)
        ).toEqual({ text: 'Hello\n#news', caret: 11 })
    })

    it('replaces the selection', () => {
        expect(
            insertSignatureAtSelection('Hello there', '#news', { start: 6, end: 11 }, undefined)
        ).toEqual({ text: 'Hello \n#news', caret: 12 })
    })

    it('replaces an untouched default prefill instead of stacking', () => {
        expect(
            insertSignatureAtSelection('— Avery', '#news', { start: 7, end: 7 }, '— Avery')
        ).toEqual({ text: '#news', caret: 5 })
        expect(
            insertSignatureAtSelection('Post. — Avery', '#news', { start: 13, end: 13 }, '— Avery')
        ).toEqual({ text: 'Post. #news', caret: 11 })
    })

    it('refuses a result past the length limit', () => {
        expect(
            insertSignatureAtSelection('Hello', '#news!', { start: 5, end: 5 }, undefined, 8)
        ).toBeNull()
    })
})
