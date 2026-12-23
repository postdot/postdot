import { describe, expect, it } from 'bun:test'

import { channelTextMeasure, firstPreviewLink, postLookFor, previewFidelity } from './index'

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
