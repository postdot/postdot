import { expect, test } from 'bun:test'

import { foundSpans } from './found-words'

const found = (text: string, words: string) =>
    foundSpans(text, words).map(([start, end]) => text.slice(start, end))

test('words are found as they are written, whatever the case, accents and spacing', () => {
    expect(found('A Café, a cafe and a CAFÉ', 'café')).toEqual(['Café', 'cafe', 'CAFÉ'])
    expect(found('Open\n  on Sunday', 'open on')).toEqual(['Open\n  on'])
    // An accent written as a letter of its own, and a picture that takes two units.
    expect(found('🥐 cafe\u0301s', 'cafe')).toEqual(['cafe'])
    expect(found('朝のカフェ', 'カフェ')).toEqual(['カフェ'])
    expect(found('Nothing', ' ')).toEqual([])
    expect(found('Nothing', 'bread')).toEqual([])
})
