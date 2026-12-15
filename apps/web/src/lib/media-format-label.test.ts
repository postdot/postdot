import { describe, expect, test } from 'bun:test'

import { mediaFormatLabel } from './media-format-label'

describe('media format words', () => {
    test('names the format the way a person reads it', () => {
        expect(mediaFormatLabel('image/webp')).toBe('WebP')
        expect(mediaFormatLabel('image/jpeg')).toBe('JPEG')
        expect(mediaFormatLabel('video/mp4')).toBe('MP4')
    })

    test('ignores parameters and casing', () => {
        expect(mediaFormatLabel('Image/PNG; charset=binary')).toBe('PNG')
    })

    test('falls back to the subtype for a format without a name', () => {
        expect(mediaFormatLabel('image/avif')).toBe('AVIF')
    })

    test('a file with no known type has no word', () => {
        expect(mediaFormatLabel(null)).toBeUndefined()
        expect(mediaFormatLabel(undefined)).toBeUndefined()
        expect(mediaFormatLabel('')).toBeUndefined()
    })
})
