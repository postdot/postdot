import { describe, expect, test } from 'bun:test'

import type { ChannelProfileDefinition } from './channel-profile'
import { composeTrackedUrl, trackTargetContent, trackUrlsInText, type UtmParams } from './utm'

const params: UtmParams = { source: 'bluesky', medium: 'social', campaign: 'Spring issue' }

const profile: ChannelProfileDefinition = {
    id: 'test-social',
    version: 1,
    profileHash: 'sha256:test-social-v1',
    schemaHash: 'sha256:test-social-schema-v1',
    origin: 'custom',
    contentSchema: { type: 'object', properties: {} },
    fieldBindings: [
        { id: 'text', semantic: 'primary_text', path: '/text' },
        { id: 'headline', semantic: 'headline', path: '/headline' },
        { id: 'language', semantic: 'language', path: '/language' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
    ],
    capabilities: {
        revision: 'test-v1',
        textFields: [
            { bindingId: 'text', acceptedSourceFormats: ['plain_text'], maxLength: 3000 },
            { bindingId: 'headline', acceptedSourceFormats: ['plain_text'], maxLength: 3000 },
            { bindingId: 'language', acceptedSourceFormats: ['plain_text'], maxLength: 35 },
        ],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/png'],
                maxItems: 4,
                accessibilityTextRequired: true,
            },
        ],
        relations: [],
    },
    execution: { kind: 'manual' },
}

describe('composeTrackedUrl', () => {
    test('adds source, medium and campaign to a plain link', () => {
        const tracked = composeTrackedUrl('https://example.com/post', params)
        const url = new URL(tracked)
        expect(url.searchParams.get('utm_source')).toBe('bluesky')
        expect(url.searchParams.get('utm_medium')).toBe('social')
        expect(url.searchParams.get('utm_campaign')).toBe('Spring issue')
    })

    test('keeps existing query parameters and the fragment', () => {
        const tracked = composeTrackedUrl('https://example.com/post?a=1#frag', params)
        const url = new URL(tracked)
        expect(url.searchParams.get('a')).toBe('1')
        expect(url.hash).toBe('#frag')
        expect(url.searchParams.get('utm_source')).toBe('bluesky')
    })

    test('omits utm_campaign when the post has no campaign', () => {
        const tracked = composeTrackedUrl('https://example.com/post', {
            source: 'mastodon',
            medium: 'social',
            campaign: null,
        })
        const url = new URL(tracked)
        expect(url.searchParams.get('utm_source')).toBe('mastodon')
        expect(url.searchParams.has('utm_campaign')).toBe(false)
    })

    test('never overwrites a link that already carries utm parameters', () => {
        const existing = 'https://example.com/post?utm_source=newsletter&utm_medium=email'
        expect(composeTrackedUrl(existing, params)).toBe(existing)
    })

    test('never rewrites a signed URL', () => {
        const signed =
            'https://cdn.example.com/image.png?X-Amz-Signature=abc123&X-Amz-Expires=60'
        expect(composeTrackedUrl(signed, params)).toBe(signed)
        const sig = 'https://example.com/a?sig=xyz'
        expect(composeTrackedUrl(sig, params)).toBe(sig)
    })

    test('leaves non-http links and unparseable values untouched', () => {
        expect(composeTrackedUrl('mailto:hello@example.com', params)).toBe(
            'mailto:hello@example.com'
        )
        expect(composeTrackedUrl('/relative/path', params)).toBe('/relative/path')
        expect(composeTrackedUrl('https://', params)).toBe('https://')
        expect(composeTrackedUrl('not a url', params)).toBe('not a url')
    })
})

describe('trackUrlsInText', () => {
    test('tracks each link in prose and keeps trailing punctuation outside', () => {
        const text = 'Read https://example.com/a, then https://example.com/b.'
        const tracked = trackUrlsInText(text, params)
        expect(tracked).toContain('https://example.com/a?utm_source=bluesky')
        expect(tracked).toContain('utm_medium=social')
        expect(tracked).toContain(', then')
        expect(tracked).toMatch(/b\?utm_source=bluesky[^ ]*\.$/)
    })

    test('leaves text without links unchanged', () => {
        expect(trackUrlsInText('No links here.', params)).toBe('No links here.')
    })

    test('does not retrack a link that already carries utm parameters', () => {
        const text = 'See https://example.com/a?utm_source=newsletter now.'
        expect(trackUrlsInText(text, params)).toBe(text)
    })
})

describe('trackTargetContent', () => {
    test('tracks prose bindings, bare link fields and thread messages only', () => {
        const content = {
            text: 'Launch day https://example.com/launch',
            headline: 'News https://example.com/headline',
            language: 'en',
            title: 'Not a prose binding https://example.com/title',
            card: { external: { uri: 'https://example.com/card', title: 'Card' } },
            link: 'https://example.com/link-post',
            thread: [{ text: 'Continuation https://example.com/more', media: [] }],
            count: 3,
        }
        const tracked = trackTargetContent(content, params, profile) as typeof content
        expect(tracked.text).toContain('utm_source=bluesky')
        expect(tracked.headline).toContain('utm_source=bluesky')
        expect(tracked.language).toBe('en')
        // A string outside the profile's prose bindings is not rewritten.
        expect(tracked.title).toBe(content.title)
        expect(tracked.card.external.uri).toContain('utm_source=bluesky')
        expect(tracked.card.external.title).toBe('Card')
        expect(tracked.link).toContain('utm_source=bluesky')
        expect(tracked.thread[0]!.text).toContain('utm_source=bluesky')
        expect(tracked.count).toBe(3)
    })

    test('never touches media subtrees, alt text, quote refs or override destinations', () => {
        const content = {
            text: 'Body https://example.com/body',
            media: [
                {
                    assetId: 'asset-1',
                    accessibilityText: 'A photo at https://example.com/alt',
                    url: 'https://cdn.example.com/signed.png?X-Amz-Signature=abc',
                },
            ],
            thread: [
                {
                    text: 'Next https://example.com/next',
                    media: [{ assetId: 'asset-2', accessibilityText: 'See https://example.com/t' }],
                },
            ],
            quoteUrl: 'https://bsky.app/profile/example.test/post/123',
            canonical_url: 'https://example.com/canonical',
            destination: 'https://hooks.example.com/override',
            signedLink: 'https://cdn.example.com/a.png?sig=xyz',
        }
        const tracked = trackTargetContent(content, params, profile) as typeof content
        expect(tracked.text).toContain('utm_source=bluesky')
        expect(tracked.media).toEqual(content.media)
        expect(tracked.thread[0]!.text).toContain('utm_source=bluesky')
        expect(tracked.thread[0]!.media).toEqual(content.thread[0]!.media)
        expect(tracked.quoteUrl).toBe(content.quoteUrl)
        expect(tracked.canonical_url).toBe(content.canonical_url)
        expect(tracked.destination).toBe(content.destination)
        expect(tracked.signedLink).toBe(content.signedLink)
    })

    test('does not mutate the input content', () => {
        const content = { text: 'See https://example.com/a' }
        trackTargetContent(content, params, profile)
        expect(content.text).toBe('See https://example.com/a')
    })

    test('leaves ids and numbers untouched', () => {
        const content = { text: 'Plain', id: 'pub-1', count: 3 }
        const tracked = trackTargetContent(content, params, profile) as typeof content
        expect(tracked).toEqual(content)
    })
})
