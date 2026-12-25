import { describe, expect, it } from 'bun:test'

import {
    completeWord,
    emojiSegments,
    insertEmoji,
    matchingEmojis,
    wordQueryAt,
} from './word-suggestions'

const at = (text: string) => wordQueryAt(text, text.length)
const emoji = (shortcode: string) => ({
    shortcode,
    staticImageUrl: `/${shortcode}`,
    category: null,
})
const sets = [
    { channelId: 'a', instance: 'one', emojis: ['big_cat', 'cat_happy', 'dog'].map(emoji) },
    { channelId: 'b', instance: 'two', emojis: ['cat_happy', 'wild_cat'].map(emoji) },
]

describe('the word under the caret', () => {
    it('asks for an account or an emoji after two characters', () => {
        expect(at('Hello @al')).toEqual({ kind: 'account', start: 6, query: 'al' })
        expect(at('Hello :ca')).toEqual({ kind: 'emoji', start: 6, query: 'ca' })
        for (const text of ['Hello @a', ':c', 'at 10:30', 'me@example', ':cat:do', 'a: bc'])
            expect(at(text)).toBeNull()
    })

    it('is read at the caret, not at the end of the text', () => {
        const text = 'With @ali today'
        const query = wordQueryAt(text, 9)
        expect(query).toMatchObject({ start: 5, query: 'ali' })
        expect(completeWord(text, 9, query!, 'alice@one.social')).toEqual({
            text: 'With @alice@one.social today',
            caret: 23,
        })
    })
})

describe('server emojis', () => {
    it('puts names that start with the words first, and each name once', () => {
        const names = (query: string, limit = 9) =>
            matchingEmojis(sets, query, limit).map(({ shortcode }) => shortcode)
        expect(names('cat')).toEqual(['cat_happy', 'big_cat', 'wild_cat'])
        expect(names('', 2)).toHaveLength(2)
    })

    it('stands apart from the letters around it', () => {
        expect(insertEmoji('Hi', { start: 2, end: 2 }, 'dog')).toEqual({
            text: 'Hi :dog: ',
            caret: 9,
        })
        expect(insertEmoji('', { start: 0, end: 0 }, 'dog').text).toBe(':dog: ')
    })

    it('is drawn only when the server knows it', () => {
        expect(emojiSegments('A :dog: and :cow:', new Map([['dog', '/dog']]))).toEqual([
            { kind: 'text', value: 'A ' },
            { kind: 'emoji', shortcode: 'dog', imageUrl: '/dog' },
            { kind: 'text', value: ' and :cow:' },
        ])
    })
})
