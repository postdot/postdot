import { describe, expect, it } from 'bun:test'

import type { ChannelProfileDefinition } from '@postdot/core'

import { assessPinnedTargetMedia, resolveTargetMedia } from './publication-media'

// A media field allows 1,000 bytes in total for one message. Each picture
// below is 600 bytes, so either one fits alone and the pair does not.
const profile = {
    fieldBindings: [
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId' },
        },
    ],
    capabilities: {
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/png'],
                maxItems: 4,
                maxTotalBytes: 1_000,
            },
        ],
    },
} as unknown as ChannelProfileDefinition

const content = { media: [{ assetId: 'a' }, { assetId: 'b' }] } as never

const media = {
    getAsset: async (_projectId: string, assetId: string) => ({
        asset: { state: 'ready', defaultAccessibilityText: null },
        representations: [
            {
                id: `rep-${assetId}`,
                state: 'ready',
                kind: 'original',
                family: 'image',
                detectedContentType: 'image/png',
                byteSize: 600,
                durationMs: null,
                width: 10,
                height: 10,
            },
        ],
    }),
} as never

const pinned = [
    {
        id: 'row-0',
        projectId: 'p',
        targetRevisionId: 't',
        assetId: 'a',
        representationId: 'rep-a',
        position: 0,
        contentPath: '/media/0',
        role: null,
        accessibilityText: null,
        threadPosition: null,
    },
    {
        id: 'row-1',
        projectId: 'p',
        targetRevisionId: 't',
        assetId: 'b',
        representationId: 'rep-b',
        position: 1,
        contentPath: '/media/1',
        role: null,
        accessibilityText: null,
        threadPosition: null,
    },
] as never

describe('the total size of one message media field', () => {
    it('counts every picture of the message, not each picture alone', async () => {
        const issues = await assessPinnedTargetMedia(
            profile,
            content,
            'p',
            'actor',
            media,
            pinned,
            false
        )
        expect(issues.map(issue => issue.code)).toContain('profile.media_total_size_exceeded')
        await expect(
            resolveTargetMedia(profile, content, 'p', 'actor', media, false)
        ).rejects.toThrow('exceeds its total byte limit')
    })
})
