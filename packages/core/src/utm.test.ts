import { describe, expect, test } from 'bun:test'

import { composeTrackedUrl, trackTargetContent, trackUrlsInText, type UtmParams } from './utm'

const params: UtmParams = { source: 'bluesky', medium: 'social', campaign: 'Spring issue' }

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
    test('tracks prose fields, bare link-card fields and thread messages', () => {
        const content = {
            text: 'Launch day https://example.com/launch',
            card: { external: { uri: 'https://example.com/card', title: 'Card' } },
            thread: [{ text: 'Continuation https://example.com/more', media: [] }],
            language: 'en',
            count: 3,
        }
        const tracked = trackTargetContent(content, params) as typeof content
        expect(tracked.text).toContain('utm_source=bluesky')
        expect(tracked.card.external.uri).toContain('utm_source=bluesky')
        expect(tracked.card.external.title).toBe('Card')
        expect(tracked.thread[0]!.text).toContain('utm_source=bluesky')
        expect(tracked.language).toBe('en')
        expect(tracked.count).toBe(3)
    })

    test('does not mutate the input content', () => {
        const content = { text: 'See https://example.com/a' }
        trackTargetContent(content, params)
        expect(content.text).toBe('See https://example.com/a')
    })

    test('leaves media asset references and ids untouched', () => {
        const content = {
            media: [{ assetId: 'asset-1', accessibilityText: 'A photo' }],
            id: 'pub-1',
        }
        const tracked = trackTargetContent(content, params) as typeof content
        expect(tracked.media[0]!.assetId).toBe('asset-1')
        expect(tracked.id).toBe('pub-1')
    })
})
