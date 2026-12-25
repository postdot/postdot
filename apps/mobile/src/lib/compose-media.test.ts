import { describe, expect, test } from 'bun:test'

import {
    composeMediaAltState,
    libraryMediaKey,
    moveComposeMediaKey,
    orderedComposeMedia,
    pickedMediaKey,
    replaceComposeMediaKey,
} from './compose-media'

const blueskyLike = {
    fieldBindings: [
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
    ],
    contentSchema: {
        type: 'object',
        properties: {
            media: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string' },
                        accessibilityText: { type: 'string', minLength: 1, maxLength: 100 },
                    },
                    required: ['assetId', 'accessibilityText'],
                },
            },
        },
    },
    capabilities: {
        mediaFields: [{ bindingId: 'media', accessibilityTextRequired: true }],
    },
}

const optionalLike = {
    fieldBindings: [
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
    ],
    contentSchema: {
        type: 'object',
        properties: {
            media: {
                type: 'array',
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string' },
                        accessibilityText: { type: 'string', maxLength: 50 },
                    },
                },
            },
        },
    },
    capabilities: {
        mediaFields: [{ bindingId: 'media', accessibilityTextRequired: false }],
    },
}

describe('compose media ordering and alt text', () => {
    test('merges local picks and library assets in explicit order and falls back cleanly', () => {
        const picked = [
            { uri: 'file:///a.jpg', fileName: 'a.jpg', accessibilityText: 'First' },
            { uri: 'file:///b.jpg', fileName: 'b.jpg' },
        ]
        const library = [{ assetId: 'asset-1', fileName: 'c.jpg', accessibilityText: 'Library' }]

        expect(orderedComposeMedia(picked, library).map(item => item.fileName)).toEqual([
            'a.jpg',
            'b.jpg',
            'c.jpg',
        ])

        const reordered = orderedComposeMedia(picked, library, [
            libraryMediaKey('asset-1'),
            pickedMediaKey('file:///b.jpg'),
            'stale:key',
        ])
        expect(reordered.map(item => item.fileName)).toEqual(['c.jpg', 'b.jpg', 'a.jpg'])
        expect(reordered[0]?.accessibilityText).toBe('Library')
    })

    test('moves items earlier and later within bounds and replaces edited keys in place', () => {
        const keys = ['picked:a', 'library:1', 'picked:b']
        expect(moveComposeMediaKey(keys, 'picked:a', 'earlier')).toEqual(keys)
        expect(moveComposeMediaKey(keys, 'picked:b', 'later')).toEqual(keys)
        expect(moveComposeMediaKey(keys, 'library:1', 'earlier')).toEqual([
            'library:1',
            'picked:a',
            'picked:b',
        ])
        expect(moveComposeMediaKey(keys, 'picked:a', 'later')).toEqual([
            'library:1',
            'picked:a',
            'picked:b',
        ])
        expect(replaceComposeMediaKey(keys, 'picked:a', 'library:9')).toEqual([
            'library:9',
            'library:1',
            'picked:b',
        ])
    })

    test('reports missing required alt text and strictest character limit across channels', () => {
        const items = orderedComposeMedia(
            [
                { uri: 'file:///a.jpg', fileName: 'a.jpg', accessibilityText: '' },
                { uri: 'file:///b.jpg', fileName: 'b.jpg', accessibilityText: 'a'.repeat(60) },
            ],
            []
        )
        const profiles = new Map<string, unknown>([
            ['bsky', blueskyLike],
            ['opt', optionalLike],
        ])

        const state = composeMediaAltState(items, ['bsky', 'opt'], profiles)
        expect(state.required).toBe(true)
        expect(state.requiredChannelIds).toEqual(['bsky'])
        expect(state.maxLength).toBe(50)
        expect(state.missingKeys).toEqual([pickedMediaKey('file:///a.jpg')])
        expect(state.overLimitKeys).toEqual([pickedMediaKey('file:///b.jpg')])
    })
})
