import { describe, expect, test } from 'bun:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import type { MediaReference } from '@/lib/api'
import { LanguageProvider } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { MediaAssetCard, splitFilenameForMiddleTruncation } from './media-asset-card'

/* RC-080 pass 2: two files sharing a long prefix must stay distinguishable in the
   media picker. The split keeps the distinguishing end visible at any width. */

describe('splitFilenameForMiddleTruncation', () => {
    test('head and tail rejoin into the original name', () => {
        for (const name of [
            'field-notes-cover-morning.png',
            'field-notes-cover-evening.png',
            'a.png',
            'ab',
            '',
        ]) {
            const { head, tail } = splitFilenameForMiddleTruncation(name)
            expect(head + tail).toBe(name)
        }
    })

    test('the tail keeps the extension and the distinguishing suffix', () => {
        const morning = splitFilenameForMiddleTruncation('field-notes-cover-morning.png')
        const evening = splitFilenameForMiddleTruncation('field-notes-cover-evening.png')
        expect(morning.tail.endsWith('.png')).toBe(true)
        expect(evening.tail.endsWith('.png')).toBe(true)
        // The two names share their head prefix; their tails differ.
        expect(morning.tail).not.toBe(evening.tail)
        expect(morning.head).toBe(evening.head)
    })

    test('the tail is bounded so the head keeps room to truncate', () => {
        const { head, tail } = splitFilenameForMiddleTruncation(
            'a-very-long-shared-prefix-that-goes-on-and-on-final.png'
        )
        expect(tail.length).toBeLessThanOrEqual(16)
        expect(head.length).toBeGreaterThan(0)
    })
})

function mediaReference(family: 'image' | 'video'): MediaReference {
    return {
        asset: {
            id: 'asset-1',
            projectId: 'project-1',
            originalFilename: family === 'image' ? 'red-kite.png' : 'red-kite.mp4',
            state: 'ready',
            generationKind: null,
            generation: null,
        },
        representations: [
            {
                id: 'rep-1',
                kind: 'original',
                state: 'ready',
                family,
                width: 1024,
                height: 768,
            },
        ],
    } as unknown as MediaReference
}

function renderCard(asset: MediaReference, onEdit?: (asset: MediaReference) => void) {
    return renderToStaticMarkup(
        createElement(
            LanguageProvider,
            null,
            createElement(MediaAssetCard, {
                asset,
                interactionDisabled: false,
                projectId: 'project-1',
                selected: undefined,
                selectable: false,
                onEdit,
                onToggle: () => {},
            })
        )
    )
}

describe('MediaAssetCard edit action', () => {
    test('an image card exposes Edit image directly, outside the menu', () => {
        const html = renderCard(mediaReference('image'), () => {})
        expect(html).toContain('data-media-asset-edit="true"')
        expect(html).toContain(`aria-label="${m.media_edit_image()}"`)
        expect(html).not.toContain('data-media-asset-action="meme"')
    })

    test('a video card has no direct edit control', () => {
        const html = renderCard(mediaReference('video'), () => {})
        expect(html).not.toContain('data-media-asset-edit="true"')
    })

    test('without an edit handler the card exposes no direct edit control', () => {
        const html = renderCard(mediaReference('image'))
        expect(html).not.toContain('data-media-asset-edit="true"')
    })
})
