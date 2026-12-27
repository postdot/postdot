import { describe, expect, it } from 'bun:test'

import { normalizeMastodonInstanceOrigin } from '@postdot/mastodon'
import { normalizeMisskeySiteUrl } from '@postdot/misskey'
import { normalizePixelfedInstanceUrl } from '@postdot/pixelfed'

import { hasUnsupportedEndpointPath } from './endpoint-url'

describe('hasUnsupportedEndpointPath', () => {
    it('detects a valid origin URL that only fails because of a path', () => {
        expect(
            hasUnsupportedEndpointPath(
                'https://example.com/social',
                normalizeMastodonInstanceOrigin
            )
        ).toBe(true)
        expect(
            hasUnsupportedEndpointPath('https://example.com/social', normalizePixelfedInstanceUrl)
        ).toBe(true)
        expect(
            hasUnsupportedEndpointPath('https://example.com/social', normalizeMisskeySiteUrl)
        ).toBe(true)
    })

    it('returns false when credentials, query, fragment, insecure scheme, or blocked host are present', () => {
        for (const bad of [
            'https://user:pass@example.com/social',
            'https://example.com/social?a=1',
            'https://example.com/social#top',
            'http://example.com/social',
            'https://example.com/',
            'https://example.com',
            'not-a-url',
        ]) {
            expect(hasUnsupportedEndpointPath(bad, normalizeMastodonInstanceOrigin)).toBe(false)
            expect(hasUnsupportedEndpointPath(bad, normalizePixelfedInstanceUrl)).toBe(false)
            expect(hasUnsupportedEndpointPath(bad, normalizeMisskeySiteUrl)).toBe(false)
        }
        // Pixelfed blocks link-local / metadata hostnames even without a path.
        expect(
            hasUnsupportedEndpointPath(
                'https://169.254.169.254/latest',
                normalizePixelfedInstanceUrl
            )
        ).toBe(false)
    })
})
