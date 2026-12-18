// cspell:ignore Sigllo — the concatenation of the inserted "Sig" and the "llo" tail of "Hello"
import { describe, expect, it } from 'bun:test'

import { insertSignatureAtSelection, insertTextAtSelection } from './text-insertion'

describe('insertTextAtSelection', () => {
    it('inserts at the caret and keeps the surrounding text', () => {
        expect(insertTextAtSelection('Hello world', 'brave ', { start: 6, end: 6 })).toBe(
            'Hello brave world'
        )
    })

    it('replaces the selected range instead of duplicating it', () => {
        expect(insertTextAtSelection('Hello world', 'there', { start: 6, end: 11 })).toBe(
            'Hello there'
        )
    })

    it('appends at the end of the text', () => {
        expect(insertTextAtSelection('Sign-off', '\n#tags', { start: 8, end: 8 })).toBe(
            'Sign-off\n#tags'
        )
    })

    it('refuses a result that would pass the field limit', () => {
        expect(insertTextAtSelection('12345', '67', { start: 5, end: 5 }, 6)).toBeNull()
        expect(insertTextAtSelection('12345', '6', { start: 5, end: 5 }, 6)).toBe('123456')
    })

    it('clamps a selection that reaches past the text', () => {
        expect(insertTextAtSelection('abc', 'd', { start: 2, end: 99 })).toBe('abd')
        expect(insertTextAtSelection('abc', 'd', { start: -4, end: 1 })).toBe('dbc')
    })
})

describe('insertSignatureAtSelection', () => {
    const defaultSig = 'Avery, Field Notes'

    it('appends on a new line at the end of a non-empty text', () => {
        expect(
            insertSignatureAtSelection('Hello world', 'SIG', { start: 11, end: 11 }, defaultSig)
        ).toBe('Hello world\nSIG')
    })

    it('inserts directly at the start of an empty text', () => {
        expect(insertSignatureAtSelection('', 'SIG', { start: 0, end: 0 }, defaultSig)).toBe('SIG')
    })

    it('inserts directly after a newline', () => {
        expect(insertSignatureAtSelection('Hello\n', 'SIG', { start: 6, end: 6 }, defaultSig)).toBe(
            'Hello\nSIG'
        )
    })

    it('adds a line break when the caret is mid-line', () => {
        expect(
            insertSignatureAtSelection('Hello world', 'SIG', { start: 5, end: 5 }, defaultSig)
        ).toBe('Hello\nSIG world')
    })

    it('replaces the default prefill when the whole text is the default signature', () => {
        expect(
            insertSignatureAtSelection(defaultSig, 'New Sig', { start: 18, end: 18 }, defaultSig)
        ).toBe('New Sig')
    })

    it('replaces a trailing default prefill when the caret is inside it', () => {
        expect(
            insertSignatureAtSelection(
                'Hello\n' + defaultSig,
                'New Sig',
                { start: 24, end: 24 },
                defaultSig
            )
        ).toBe('Hello\nNew Sig')
    })

    it('does not replace when the picked signature is the default itself', () => {
        expect(
            insertSignatureAtSelection(defaultSig, defaultSig, { start: 18, end: 18 }, defaultSig)
        ).toBe(defaultSig + '\n' + defaultSig)
    })

    it('does not replace when the caret is outside the trailing default', () => {
        expect(
            insertSignatureAtSelection(
                'Hello\n' + defaultSig,
                'New Sig',
                { start: 2, end: 2 },
                defaultSig
            )
        ).toBe('He\nNew Sigllo\n' + defaultSig)
    })

    it('refuses a result that would pass the field limit', () => {
        expect(
            insertSignatureAtSelection('Hello', 'SIG', { start: 5, end: 5 }, defaultSig, 8)
        ).toBeNull()
        expect(
            insertSignatureAtSelection('Hello', 'SIG', { start: 5, end: 5 }, defaultSig, 9)
        ).toBe('Hello\nSIG')
    })
})
