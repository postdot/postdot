import { describe, expect, test } from 'bun:test'

import {
    lookupCustomEmojiImage,
    registerCustomEmojiImages,
    splitCustomEmojiText,
} from './custom-emoji-registry'

describe('custom emoji registry', () => {
    test('registers images and looks them up by shortcode', () => {
        registerCustomEmojiImages([
            { shortcode: 'party', imageUrl: 'https://social.example/emoji/party.gif' },
        ])
        expect(lookupCustomEmojiImage('party')).toBe('https://social.example/emoji/party.gif')
        expect(lookupCustomEmojiImage('unknown')).toBeNull()
    })

    test('keeps the first image for a shortcode two servers share', () => {
        registerCustomEmojiImages([
            { shortcode: 'shared', imageUrl: 'https://one.example/emoji/shared.png' },
        ])
        registerCustomEmojiImages([
            { shortcode: 'shared', imageUrl: 'https://two.example/emoji/shared.png' },
        ])
        expect(lookupCustomEmojiImage('shared')).toBe('https://one.example/emoji/shared.png')
    })
})

describe('splitCustomEmojiText', () => {
    test('splits known shortcodes into emoji segments and keeps the rest as text', () => {
        registerCustomEmojiImages([
            { shortcode: 'party', imageUrl: 'https://social.example/emoji/party.gif' },
        ])
        expect(splitCustomEmojiText('hello :party: world')).toEqual([
            { kind: 'text', value: 'hello ' },
            {
                kind: 'emoji',
                shortcode: 'party',
                imageUrl: 'https://social.example/emoji/party.gif',
            },
            { kind: 'text', value: ' world' },
        ])
    })

    test('leaves unknown shortcodes and colon pairs as plain text', () => {
        expect(splitCustomEmojiText('a :unknown: b')).toEqual([
            { kind: 'text', value: 'a :unknown: b' },
        ])
        expect(splitCustomEmojiText('12:30 and ::')).toEqual([
            { kind: 'text', value: '12:30 and ::' },
        ])
        expect(splitCustomEmojiText('')).toEqual([])
    })

    test('renders several emoji in one text', () => {
        registerCustomEmojiImages([
            { shortcode: 'one', imageUrl: 'https://social.example/emoji/one.png' },
            { shortcode: 'two', imageUrl: 'https://social.example/emoji/two.png' },
        ])
        const segments = splitCustomEmojiText(':one::two:')
        expect(segments.filter(segment => segment.kind === 'emoji')).toHaveLength(2)
    })
})
