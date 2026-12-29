import { describe, expect, it } from 'bun:test'

import {
    channelTextMeasure,
    firstPreviewLink,
    pictureStrip,
    postLookFor,
    previewFidelity,
    previewPictures,
    stripRatio,
} from './index'

const profile = (capability: Record<string, unknown>) => ({
    fieldBindings: [{ id: 'text', path: '/text', semantic: 'primary_text' }],
    capabilities: {
        textFields: [{ bindingId: 'text', acceptedSourceFormats: ['plain_text'], ...capability }],
        mediaFields: [],
    },
})
const rule = (contractId: string) => postLookFor({ kind: 'built_in', contractId })?.text
const link = `https://example.org/${'a'.repeat(200)}`

describe('channelTextMeasure', () => {
    it('counts for each network as the network counts', () => {
        const x = channelTextMeasure(
            profile({ maxLength: 1_000_000, maxWeightedLength: 280 }),
            rule('x')
        )
        expect([x?.limit, x?.count(link), x?.count('字')]).toEqual([280, 23, 2])

        const mastodon = channelTextMeasure(profile({ maxLength: 500 }), rule('mastodon'))
        expect([mastodon?.limit, mastodon?.count(link)]).toEqual([500, 23])
    })

    it('keeps the limit of a network that declares no counting of its own', () => {
        const telegram = channelTextMeasure(profile({ maxLength: 4096 }), rule('telegram'))
        expect([telegram?.limit, telegram?.count('abc')]).toEqual([4096, 3])
        expect(channelTextMeasure(profile({ maxLength: null }), rule('facebook'))).toBeNull()
    })
})

describe('previewFidelity', () => {
    it('folds where the feed folds, and names what will not publish', () => {
        const text = 'word '.repeat(700).trim()
        const { fold, exclusions } = previewFidelity({
            rule: rule('linkedin'),
            profile: profile({ maxLength: 3_000 }),
            text,
            media: [],
        })
        expect(fold?.(text).folded).toBe(true)
        expect(fold?.(text).shown.length).toBeLessThanOrEqual(210)
        expect(exclusions.map(({ kind }) => kind)).toEqual(['text_over_limit'])
    })
})

it('has no look for a channel described by hand', () => {
    expect(postLookFor({ kind: 'custom' })).toBeNull()
    expect(postLookFor({ kind: 'built_in', contractId: 'toString' })).toBeNull()
})

it('reads the first link without the punctuation that follows it', () => {
    expect(firstPreviewLink('See (https://example.org/a?b=1). Then https://other.test')).toEqual({
        href: 'https://example.org/a?b=1',
        host: 'example.org',
        path: '/a?b=1',
    })
})

it('draws a row from the fifth picture, on the networks that do and under rules that allow it', () => {
    const look = (contractId: string) => postLookFor({ kind: 'built_in', contractId })
    expect(pictureStrip(look('x'), 21, 20)?.shown).toBe(20)
    expect(pictureStrip(look('bluesky'), 5, 10)?.shown).toBe(5)
    for (const [network, count, limit] of [
        ['bluesky', 4, 10],
        ['bluesky', 10, 4],
        ['mastodon', 5, null],
    ] as const)
        expect(pictureStrip(look(network), count, limit)).toBeNull()

    // A panorama is cropped to the widest shape, and an unknown size reads as a square.
    const strip = pictureStrip(look('bluesky'), 5, 10)!
    expect([stripRatio(strip, 4000, 1000), stripRatio(strip, null, null)]).toEqual([1.5, 1])
})

it('leaves out pictures past the limit of a gallery, and keeps the extra ones of an article', () => {
    const look = (contractId: string) => postLookFor({ kind: 'built_in', contractId })
    const pictures = ['one', 'two', 'three']
    expect(previewPictures(look('x'), pictures, 2)).toEqual(['one', 'two'])
    expect(previewPictures(look('devto'), pictures, 1)).toEqual(pictures)
})
