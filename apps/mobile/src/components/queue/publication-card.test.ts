import { describe, expect, it } from 'bun:test'

import type { QueuePublication } from '../../lib/queue'
import {
    cardThumbnailSource,
    hasCardThumbnail,
    publicationCardText,
    publicationPill,
    publicationThumbnail,
} from './publication-card'

function publication(overrides: Partial<QueuePublication> = {}): QueuePublication {
    return {
        id: 'pub-1',
        postId: 'post-1',
        channelId: 'channel-1',
        channelName: 'Blog',
        channelProfileId: 'bluesky',
        state: 'scheduled',
        scheduledAt: null,
        publishedAt: null,
        deliveryMode: 'automatic',
        reviewState: 'compatible',
        postTitle: 'Launch day',
        sourceExcerpt: 'The autumn release is live.',
        draftReviewState: 'compatible',
        errorMessage: null,
        mediaCount: 0,
        mediaAssetIds: [],
        externalUrl: null,
        ...overrides,
    }
}

const now = new Date(2026, 11, 10, 12).getTime()

describe('publicationPill', () => {
    it('flags failures before every other state', () => {
        expect(publicationPill(publication({ state: 'failed' }), now)).toEqual({
            labelKey: 'state_failed',
            tone: 'failed',
        })
        expect(publicationPill(publication({ state: 'ambiguous' }), now)).toEqual({
            labelKey: 'state_ambiguous',
            tone: 'failed',
        })
    })

    it('flags review-required work as waiting on a person', () => {
        expect(
            publicationPill(
                publication({ state: 'draft', draftReviewState: 'review_required' }),
                now
            )
        ).toEqual({ labelKey: 'review_required', tone: 'attention' })
    })

    it('flags a due manual publication', () => {
        expect(
            publicationPill(
                publication({
                    deliveryMode: 'manual',
                    scheduledAt: now - 3_600_000,
                }),
                now
            )
        ).toEqual({ labelKey: 'queue_manual_due', tone: 'attention' })
        expect(
            publicationPill(
                publication({
                    deliveryMode: 'manual',
                    scheduledAt: now + 3_600_000,
                }),
                now
            )?.labelKey
        ).toBe('state_scheduled')
    })

    it('uses the lifecycle word for drafts and scheduled work', () => {
        expect(publicationPill(publication({ state: 'draft' }), now)).toEqual({
            labelKey: 'state_draft',
            tone: 'draft',
        })
        expect(publicationPill(publication({ state: 'ready' }), now)?.labelKey).toBe('state_ready')
        expect(publicationPill(publication({ state: 'publishing' }), now)?.labelKey).toBe(
            'state_publishing'
        )
    })

    it('shows no pill for published or cancelled work', () => {
        expect(publicationPill(publication({ state: 'published' }), now)).toBeNull()
        expect(publicationPill(publication({ state: 'cancelled' }), now)).toBeNull()
    })
})

describe('publicationCardText', () => {
    it('headlines a real title above the excerpt', () => {
        expect(publicationCardText(publication())).toEqual({
            title: 'Launch day',
            excerpt: 'The autumn release is live.',
        })
    })

    it('lets the excerpt carry the card when there is no title', () => {
        expect(publicationCardText(publication({ postTitle: null }))).toEqual({
            title: null,
            excerpt: 'The autumn release is live.',
        })
    })

    it('never repeats the same text as title and excerpt', () => {
        expect(
            publicationCardText(
                publication({ postTitle: 'Same words', sourceExcerpt: 'Same words' })
            )
        ).toEqual({ title: 'Same words', excerpt: null })
    })

    it('treats blank strings as absent', () => {
        expect(publicationCardText(publication({ postTitle: '  ', sourceExcerpt: '' }))).toEqual({
            title: null,
            excerpt: null,
        })
    })
})

describe('publicationThumbnail', () => {
    it('previews the first attachment and counts the rest', () => {
        expect(
            publicationThumbnail(publication({ mediaCount: 3, mediaAssetIds: ['a', 'b', 'c'] }))
        ).toEqual({ assetId: 'a', extraCount: 2 })
    })

    it('falls back to the asset list when the count is missing', () => {
        expect(publicationThumbnail(publication({ mediaAssetIds: ['a', 'b'] }))).toEqual({
            assetId: 'a',
            extraCount: 1,
        })
        expect(publicationThumbnail(publication({ mediaAssetIds: ['a'] }))).toEqual({
            assetId: 'a',
            extraCount: 0,
        })
    })

    it('returns null when the publication carries no previewable media', () => {
        expect(publicationThumbnail(publication({ mediaCount: 2 }))).toBeNull()
        expect(hasCardThumbnail(publication())).toBe(false)
        expect(hasCardThumbnail(publication({ mediaAssetIds: ['a'] }))).toBe(true)
    })
})

describe('cardThumbnailSource', () => {
    it('loads the authenticated thumbnail variant for the first asset', () => {
        const source = cardThumbnailSource(
            publication({ mediaAssetIds: ['asset 1'] }),
            'https://postdot.example.com',
            { kind: 'apiKey', token: 'secret-token' },
            'project 1'
        )
        expect(source?.uri).toBe(
            'https://postdot.example.com/api/projects/project%201/media/asset%201/content?variant=thumbnail'
        )
        expect(source?.headers.authorization).toBe('Bearer secret-token')
    })

    it('returns null without attachments', () => {
        expect(
            cardThumbnailSource(
                publication(),
                'https://postdot.example.com',
                { kind: 'apiKey', token: 'secret-token' },
                'project-1'
            )
        ).toBeNull()
    })
})
