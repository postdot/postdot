import { describe, expect, test } from 'bun:test'

import { appendGifLink, decideGifDelivery, gifLinkRenders } from './gif'

describe('GIF delivery decision', () => {
    test('a platform that animates a linked GIF receives the link, whatever the channel opted into', () => {
        expect(decideGifDelivery({ providerId: 'bluesky', reuploadEnabled: false })).toEqual({
            delivery: 'link',
        })
        expect(decideGifDelivery({ providerId: 'discord', reuploadEnabled: true })).toEqual({
            delivery: 'link',
        })
    })

    test('a platform that needs a file gets nothing until the channel opts in', () => {
        for (const providerId of ['x', 'telegram', 'mastodon', 'linkedin', 'threads']) {
            expect(decideGifDelivery({ providerId, reuploadEnabled: false })).toEqual({
                delivery: 'omitted',
                reason: 'reupload_not_enabled',
            })
            expect(decideGifDelivery({ providerId, reuploadEnabled: true })).toEqual({
                delivery: 'reupload',
            })
        }
    })

    test('a channel opting in changes nothing where a link already animates', () => {
        expect(gifLinkRenders('bluesky')).toBe(true)
        expect(gifLinkRenders('x')).toBe(false)
    })
})

describe('GIF link in post text', () => {
    test('appends the link after the text with one separating space', () => {
        expect(appendGifLink('Hello there', 'https://klipy.example/a.gif', 300)).toBe(
            'Hello there https://klipy.example/a.gif'
        )
    })

    test('writes the link alone when the post has no text yet', () => {
        expect(appendGifLink('', 'https://klipy.example/a.gif', 300)).toBe(
            'https://klipy.example/a.gif'
        )
    })

    test('refuses a link that would not fit, so the caller keeps its own text', () => {
        expect(appendGifLink('Hello', 'https://klipy.example/a.gif', 20)).toBeNull()
    })
})
