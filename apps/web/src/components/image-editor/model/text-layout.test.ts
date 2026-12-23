import { expect, test } from 'bun:test'

import { wrapText } from './text-layout'

const measure = (text: string) => text.length

test('wraps at spaces, keeps line breaks and splits a word that cannot fit', () => {
    expect(wrapText('one two three', 7, measure)).toEqual(['one two', 'three'])
    expect(wrapText('one\n\ntwo', 10, measure)).toEqual(['one', '', 'two'])
    expect(wrapText('a abcdefgh', 3, measure)).toEqual(['a', 'abc', 'def', 'gh'])
})
