import { describe, expect, it } from 'bun:test'

import {
    createManualChannelProfile,
    adaptSourceContentToProfile,
    applySourceContentToTarget,
    addMediaToTarget,
    convertTargetContentToProfile,
    extractTargetMediaReferences,
    type ChannelProfileDefinition,
    validateTargetContent,
} from './index'

describe('target content', () => {
    it('adapts shared source semantics into a channel profile', () => {
        const target = adaptSourceContentToProfile(
            {
                body: { text: 'A channel-ready message', format: 'markdown' },
                headline: 'A headline',
                language: 'en-US',
                media: [{ assetId: 'asset-1', accessibilityText: 'A preview' }],
            },
            createManualChannelProfile()
        )

        expect(target).toEqual({
            body: 'A channel-ready message',
            headline: 'A headline',
            language: 'en-US',
            media: [{ assetId: 'asset-1', accessibilityText: 'A preview' }],
        })
    })

    it('replaces declared source copy without discarding destination-specific fields', () => {
        const original = {
            body: 'Adapted',
            headline: 'Adapted title',
            media: [{ assetId: 'old' }],
            language: 'fr',
            tags: ['local'],
        }
        const profile = createManualChannelProfile()
        const applied = applySourceContentToTarget(
            { body: { text: 'New source', format: 'plain_text' }, media: [] },
            profile,
            original
        )
        expect(applied).toEqual({ body: 'New source', media: [], language: 'fr', tags: ['local'] })
        expect(original.body).toBe('Adapted')
        expect(original.headline).toBe('Adapted title')
        const nested = {
            ...profile,
            fieldBindings: profile.fieldBindings.map(binding =>
                binding.semantic === 'primary_text'
                    ? { ...binding, path: '/article/body' }
                    : binding
            ),
        }
        expect(
            applySourceContentToTarget(
                { body: { text: 'Nested source', format: 'plain_text' }, media: [] },
                nested,
                { article: { body: 'Old', caption: 'Keep me' }, language: 'fr' }
            )
        ).toEqual({
            article: { body: 'Nested source', caption: 'Keep me' },
            media: [],
            language: 'fr',
        })
    })

    it('adds media to one version and keeps its own words and media', () => {
        const profile = createManualChannelProfile()
        const content = { body: 'Its own words', media: [{ assetId: 'own' }] }
        const added = [{ assetId: 'own' }, { assetId: 'new', accessibilityText: 'A poster' }]
        const changed = addMediaToTarget(profile, content, added)
        expect(changed).toEqual({
            body: 'Its own words',
            media: [{ assetId: 'own' }, { assetId: 'new', accessibilityText: 'A poster' }],
        })
        expect(content.media).toHaveLength(1)
        expect(addMediaToTarget(profile, changed!, added)).toBeNull()
        const words = {
            ...profile,
            fieldBindings: profile.fieldBindings.filter(item => item.semantic !== 'ordered_media'),
        }
        expect(addMediaToTarget(words, { body: 'Words' }, added)).toBeNull()
    })

    it('validates target content without changing the caller value', () => {
        const profile = createManualChannelProfile()
        const content = { body: 'A valid message', media: [] }

        const result = validateTargetContent(profile, content)

        expect(result).toMatchObject({ ok: true, value: content })
        expect(content).toEqual({ body: 'A valid message', media: [] })
        expect(validateTargetContent(profile, { body: '', media: [] })).toMatchObject({ ok: false })
    })

    it('extracts ordered media references with stable item paths', () => {
        const references = extractTargetMediaReferences(createManualChannelProfile(), {
            body: 'A message',
            media: [
                { assetId: 'asset-1', accessibilityText: 'First image' },
                { assetId: 'asset-2' },
            ],
        })

        expect(references).toEqual([
            {
                bindingId: 'media',
                itemIndex: 0,
                contentPath: '/media/0',
                assetId: 'asset-1',
                accessibilityText: 'First image',
                role: null,
                threadPosition: null,
            },
            {
                bindingId: 'media',
                itemIndex: 1,
                contentPath: '/media/1',
                assetId: 'asset-2',
                accessibilityText: null,
                role: null,
                threadPosition: null,
            },
        ])
    })

    it('carries generic content to a platform profile by field meaning (GH #146)', () => {
        const platform: ChannelProfileDefinition = {
            ...createManualChannelProfile(),
            id: 'platform-post',
            contentSchema: {
                type: 'object',
                properties: {
                    text: { type: 'string' },
                    images: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: { id: { type: 'string' }, alt: { type: 'string' } },
                        },
                    },
                },
            },
            fieldBindings: [
                { id: 'text', semantic: 'primary_text', path: '/text' },
                {
                    id: 'images',
                    semantic: 'ordered_media',
                    path: '/images',
                    item: { assetIdPath: '/id', accessibilityTextPath: '/alt' },
                },
            ],
        }
        const generic = createManualChannelProfile()

        expect(
            convertTargetContentToProfile(
                {
                    headline: 'Launch day',
                    body: 'One post, every channel.',
                    language: 'en',
                    media: [{ assetId: 'a1', accessibilityText: 'A desk' }, { assetId: 'a2' }],
                },
                generic,
                platform
            )
        ).toEqual({
            text: 'Launch day\n\nOne post, every channel.',
            images: [{ id: 'a1', alt: 'A desk' }, { id: 'a2' }],
        })
        expect(convertTargetContentToProfile({ body: 'Only text' }, generic, platform)).toEqual({
            text: 'Only text',
            images: [],
        })
        expect(
            convertTargetContentToProfile(
                { text: 'Back', images: [{ id: 'a1' }] },
                platform,
                generic
            )
        ).toEqual({ body: 'Back', media: [{ assetId: 'a1' }] })
    })

    it('carries tags across when both profiles have them', () => {
        const tagged = (path: string): ChannelProfileDefinition => ({
            ...createManualChannelProfile(),
            fieldBindings: [
                { id: 'body', semantic: 'primary_text', path: '/body' },
                { id: 'tags', semantic: 'tags', path },
            ],
        })
        expect(
            convertTargetContentToProfile(
                { body: 'Text', tags: ['launch', 'news'] },
                tagged('/tags'),
                tagged('/labels')
            )
        ).toEqual({ body: 'Text', labels: ['launch', 'news'] })
    })
})
