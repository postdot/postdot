import { describe, expect, it } from 'bun:test'

import { applyFormat, applyLink, linkAddress, type TextFormat } from './text-format'

/** `[` and `]` stand for the selection, `|` for a caret. */
function press(written: string, format: TextFormat): string {
    const caret = written.indexOf('|')
    const start = caret === -1 ? written.indexOf('[') : caret
    const end = caret === -1 ? written.indexOf(']') - 1 : caret
    const text = written.replace(/[[\]|]/g, '')
    const next = applyFormat(text, { start, end }, format)
    const { selection: at } = next
    return at.start === at.end
        ? `${next.text.slice(0, at.start)}|${next.text.slice(at.start)}`
        : `${next.text.slice(0, at.start)}[${next.text.slice(at.start, at.end)}]${next.text.slice(at.end)}`
}

describe('formatting a text', () => {
    it('puts marks around the words, and takes them off', () => {
        expect(press('the [tide] table', 'bold')).toBe('the **[tide]** table')
        expect(press('the **[tide]** table', 'bold')).toBe('the [tide] table')
        expect(press('the [tide ]table', 'italic')).toBe('the *[tide]* table')
        expect(press('the |', 'bold')).toBe('the **|**')
        expect(press('the **|**', 'bold')).toBe('the |')
    })

    it('tells bold, italic and both apart', () => {
        expect(press('**[tide]**', 'italic')).toBe('***[tide]***')
        expect(press('***[tide]***', 'bold')).toBe('*[tide]*')
        expect(press('***[tide]***', 'italic')).toBe('**[tide]**')
        expect(press('*[tide]*', 'bold')).toBe('***[tide]***')
    })

    it('writes a title or a list on whole lines', () => {
        expect(press('one\ntw|o\nthree', 'heading')).toBe('one\n## tw|o\nthree')
        expect(press('one\n## tw|o', 'heading')).toBe('one\ntw|o')
        expect(press('[one\ntwo]\nthree', 'list')).toBe('- [one\n- two]\nthree')
        expect(press('- [one\n- two]', 'list')).toBe('[one\ntwo]')
        expect(press('## on|e', 'list')).toBe('- on|e')
        expect(press('|', 'list')).toBe('- |')
    })
})

describe('a link', () => {
    it('goes on the selected words, or on its own address', () => {
        expect(applyLink('see the guide', { start: 8, end: 13 }, 'https://a.example/x').text).toBe(
            'see the [guide](https://a.example/x)'
        )
        expect(applyLink('', { start: 0, end: 0 }, 'https://a.example').text).toBe(
            '[https://a.example](https://a.example)'
        )
        expect(applyLink('a]b', { start: 0, end: 3 }, 'https://a.example/(1)').text).toBe(
            '[a\\]b](https://a.example/%281%29)'
        )
    })

    it('takes web and mail addresses only', () => {
        expect(linkAddress(' a.example/x ')).toBe('https://a.example/x')
        expect(linkAddress('mailto:hello@a.example')).toBe('mailto:hello@a.example')
        for (const typed of ['', 'javascript:alert(1)', 'two words', 'nowhere'])
            expect(linkAddress(typed)).toBeNull()
    })
})
