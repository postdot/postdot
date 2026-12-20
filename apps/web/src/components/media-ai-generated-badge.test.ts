import { describe, expect, test } from 'bun:test'

import { isAiGeneratedMediaAsset } from './media-ai-generated-badge'

describe('isAiGeneratedMediaAsset', () => {
    test('recognizes the serialized generation kind', () => {
        expect(isAiGeneratedMediaAsset({ generationKind: 'ai' })).toBe(true)
    })

    test('recognizes the stored provenance record', () => {
        expect(isAiGeneratedMediaAsset({ generation: { origin: 'ai-generated' } })).toBe(true)
    })

    test('uploads and older payloads without provenance are not AI-generated', () => {
        expect(isAiGeneratedMediaAsset({ generationKind: null, generation: null })).toBe(false)
        expect(isAiGeneratedMediaAsset({ generationKind: null })).toBe(false)
        expect(isAiGeneratedMediaAsset({})).toBe(false)
        expect(isAiGeneratedMediaAsset({ generation: { origin: 'upload' } })).toBe(false)
    })
})
