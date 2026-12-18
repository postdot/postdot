// The sample greetings are asserted in their own scripts on purpose.
// cspell:ignore Привет мир שלום עולם سلام دنیا
import { describe, expect, it } from 'bun:test'

import { contentDirection, contentTextStyle } from './text-direction'

describe('contentDirection', () => {
    it('reads Latin text as left to right', () => {
        expect(contentDirection('Hello world')).toBe('ltr')
        expect(contentDirection('Émigré au café')).toBe('ltr')
        expect(contentDirection('Привет, мир')).toBe('ltr')
        expect(contentDirection('你好世界')).toBe('ltr')
    })

    it('reads Arabic and Hebrew text as right to left', () => {
        expect(contentDirection('مرحبا بالعالم')).toBe('rtl')
        expect(contentDirection('שלום עולם')).toBe('rtl')
        expect(contentDirection('سلام دنیا')).toBe('rtl')
    })

    it('skips weak characters before the first strong one', () => {
        expect(contentDirection('  ... 123 Hello')).toBe('ltr')
        expect(contentDirection('«مرحبا»')).toBe('rtl')
        // Arabic-Indic digits are weak, so the Latin letter after them is first strong.
        expect(contentDirection('٣٤٥ hello')).toBe('ltr')
        expect(contentDirection('123 مرحبا')).toBe('rtl')
    })

    it('returns null when there is no strong character', () => {
        expect(contentDirection('')).toBeNull()
        expect(contentDirection('   ')).toBeNull()
        expect(contentDirection('123')).toBeNull()
        expect(contentDirection(null)).toBeNull()
        expect(contentDirection(undefined)).toBeNull()
    })
})

describe('contentTextStyle', () => {
    it('aligns content by its own direction', () => {
        expect(contentTextStyle('Hello')).toEqual({
            writingDirection: 'ltr',
            textAlign: 'left',
            direction: 'ltr',
        })
        expect(contentTextStyle('مرحبا')).toEqual({
            writingDirection: 'rtl',
            textAlign: 'right',
            direction: 'rtl',
        })
    })

    it('leaves the interface alignment alone without a strong character', () => {
        expect(contentTextStyle('123')).toBeUndefined()
        expect(contentTextStyle('')).toBeUndefined()
    })
})
