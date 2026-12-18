import { describe, expect, test } from 'bun:test'

import {
    THREADS_PROVIDER,
    readThreadsMediaAssetIds,
    readThreadsTextContent,
    threadsChannelProfile,
    threadsChannelProfileValidationAdapter,
} from './index'

describe('Threads channel profile', () => {
    test('declares text and mixed media capabilities', () => {
        expect(threadsChannelProfile.id).toBe(THREADS_PROVIDER)
        expect(threadsChannelProfile.execution).toEqual({
            kind: 'built_in',
            contractId: 'threads',
            revision: 'post-v1',
        })
        expect(threadsChannelProfile.capabilities.textFields[0]?.maxLength).toBe(500)
        const media = threadsChannelProfile.capabilities.mediaFields[0]!
        expect(media.families).toEqual(['image', 'video'])
        expect(media.mimeTypes).toContain('video/mp4')
        expect(media.maxItems).toBe(20)
        expect(media.allowMixedFamilies).toBe(true)
        expect(media.publicUrlRequired).toBe(true)
    })

    test('validation adapter requires text or media and non-blank values', () => {
        const validate = (content: Record<string, unknown>) =>
            threadsChannelProfileValidationAdapter.validate(threadsChannelProfile, content)

        expect(validate({ text: 'Hello', media: [] })).toEqual([])
        expect(validate({ media: [{ assetId: 'a1' }] })).toEqual([])
        expect(validate({ media: [] }).map(issue => issue.code)).toContain(
            'threads.content_required'
        )
        expect(validate({ text: '   ', media: [] }).map(issue => issue.code)).toEqual(
            expect.arrayContaining(['threads.text_blank', 'threads.content_required'])
        )
        expect(
            validate({ media: [{ assetId: 'a1', accessibilityText: '  ' }] }).map(
                issue => issue.code
            )
        ).toContain('threads.accessibility_text_blank')
    })

    test('validation adapter ignores foreign profiles', () => {
        const other = {
            ...threadsChannelProfile,
            execution: { kind: 'built_in' as const, contractId: 'x', revision: 'post-v1' },
        }
        expect(threadsChannelProfileValidationAdapter.validate(other, { media: [] })).toEqual([])
    })

    test('content readers', () => {
        expect(readThreadsTextContent({ text: ' Hello ' })).toBe(' Hello ')
        expect(readThreadsTextContent({ text: '   ' })).toBeNull()
        expect(readThreadsTextContent({})).toBeNull()
        expect(readThreadsMediaAssetIds({ media: [{ assetId: 'a' }, { assetId: 'b' }] })).toEqual([
            'a',
            'b',
        ])
        expect(readThreadsMediaAssetIds({ media: [] })).toEqual([])
        expect(readThreadsMediaAssetIds({ media: [{ nope: 1 }] })).toBeNull()
        expect(readThreadsMediaAssetIds({})).toBeNull()
        expect(
            readThreadsMediaAssetIds({
                media: Array.from({ length: 21 }, (_, i) => ({ assetId: `a${i}` })),
            })
        ).toBeNull()
    })
})
