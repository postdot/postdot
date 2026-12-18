import { describe, expect, it } from 'bun:test'

import { insertTextAtSelection } from './text-insertion'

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
