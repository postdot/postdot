import { expect, test } from 'bun:test'

import type { MediaReference } from './api'
import { mediaImageSources } from './media-image-sources'

const contentUrl = (variant?: string) => `/content${variant ? `?variant=${variant}` : ''}`

function image(
    representations: readonly Record<string, unknown>[],
    original: Record<string, unknown> = {}
): MediaReference {
    return {
        representations: [
            { kind: 'original', state: 'ready', width: 2400, isAnimated: false, ...original },
            ...representations,
        ],
    } as unknown as MediaReference
}

function derived(variant: string, width: number, state = 'ready') {
    return {
        kind: 'derived',
        state,
        processorId: 'postdot-image-preview',
        recipeJson: JSON.stringify({ variant, placeholder: 'x' }),
        width,
    }
}

test('offers every ready stored preview and the original by width', () => {
    expect(
        mediaImageSources(image([derived('thumbnail', 256), derived('preview', 768)]), contentUrl)
    ).toEqual({
        src: '/content',
        srcSet: '/content?variant=thumbnail 256w, /content?variant=preview 768w, /content 2400w',
    })
})

test('skips previews that are not ready or not smaller than the original', () => {
    expect(
        mediaImageSources(
            image([derived('thumbnail', 256, 'pending'), derived('preview', 768)], { width: 600 }),
            contentUrl
        ).srcSet
    ).toBe('/content 600w')
})

test('serves the original alone for animations and images without a width', () => {
    expect(
        mediaImageSources(image([derived('thumbnail', 256)], { isAnimated: true }), contentUrl)
    ).toEqual({ src: '/content' })
    expect(
        mediaImageSources(image([derived('thumbnail', 256)], { width: null }), contentUrl)
    ).toEqual({ src: '/content' })
})
