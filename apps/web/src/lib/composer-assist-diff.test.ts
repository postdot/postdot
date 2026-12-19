import { describe, expect, test } from 'bun:test'

import { composerAssistDiff, composerAssistDisplaySegments } from './composer-assist-diff'

function joinTypes(segments: { type: string; text: string }[], types: string[]): string {
    return segments
        .filter(segment => types.includes(segment.type))
        .map(segment => segment.text)
        .join('')
}

describe('composer assist diff', () => {
    test('identical texts give one same segment', () => {
        expect(composerAssistDiff('hello world', 'hello world')).toEqual([
            { type: 'same', text: 'hello world' },
        ])
    })

    test('empty texts give no segments', () => {
        expect(composerAssistDiff('', '')).toEqual([])
    })

    test('an insertion marks only the new words', () => {
        const segments = composerAssistDiff('Release today', 'Release today now')
        expect(joinTypes(segments, ['same', 'delete'])).toBe('Release today')
        expect(joinTypes(segments, ['same', 'insert'])).toBe('Release today now')
        expect(
            segments
                .filter(segment => segment.type === 'insert')
                .map(segment => segment.text)
                .join('')
        ).toBe(' now')
    })

    test('a deletion marks only the removed words', () => {
        const segments = composerAssistDiff('Release today now', 'Release today')
        expect(joinTypes(segments, ['same', 'delete'])).toBe('Release today now')
        expect(joinTypes(segments, ['same', 'insert'])).toBe('Release today')
        expect(
            segments
                .filter(segment => segment.type === 'delete')
                .map(segment => segment.text)
                .join('')
        ).toBe(' now')
    })

    test('a replacement marks the old words deleted and the new words inserted', () => {
        const segments = composerAssistDiff('the quick brown fox', 'the slow brown fox')
        expect(joinTypes(segments, ['same', 'delete'])).toBe('the quick brown fox')
        expect(joinTypes(segments, ['same', 'insert'])).toBe('the slow brown fox')
        const deleted = segments
            .filter(segment => segment.type === 'delete')
            .map(segment => segment.text)
            .join('')
        const inserted = segments
            .filter(segment => segment.type === 'insert')
            .map(segment => segment.text)
            .join('')
        expect(deleted).toBe('quick')
        expect(inserted).toBe('slow')
    })

    test('whitespace between words is preserved in both reconstructions', () => {
        const original = 'line one\n\nline two  spaced'
        const proposed = 'line one\nline two spaced out'
        const segments = composerAssistDiff(original, proposed)
        expect(joinTypes(segments, ['same', 'delete'])).toBe(original)
        expect(joinTypes(segments, ['same', 'insert'])).toBe(proposed)
    })

    test('very long texts fall back to a whole delete and insert', () => {
        const original = Array.from({ length: 700 }, (_, index) => `word${index}`).join(' ')
        const proposed = Array.from({ length: 700 }, (_, index) => `token${index}`).join(' ')
        expect(composerAssistDiff(original, proposed)).toEqual([
            { type: 'delete', text: original },
            { type: 'insert', text: proposed },
        ])
    })

    test('adjacent segments of the same type are merged', () => {
        const segments = composerAssistDiff('a b c d e', 'a x y d e')
        for (let index = 1; index < segments.length; index++) {
            expect(segments[index]!.type).not.toBe(segments[index - 1]!.type)
        }
    })

    test('shown segments keep a replaced word and its replacement apart', () => {
        const original = 'Draft text https://old.example'
        const proposed = 'Improved draft text https://new.example'
        const shown = composerAssistDisplaySegments(composerAssistDiff(original, proposed))
            .map(segment => segment.text)
            .join('')
        expect(shown).toBe('Draft Improved draft text https://old.example https://new.example')
    })

    test('shown segments add no second space where the change already carries one', () => {
        const shown = composerAssistDisplaySegments([
            { type: 'delete', text: 'word ' },
            { type: 'insert', text: 'next' },
        ])
            .map(segment => segment.text)
            .join('')
        expect(shown).toBe('word next')
    })

    test('shown segments keep an insertion before a deletion apart too', () => {
        const shown = composerAssistDisplaySegments([
            { type: 'insert', text: 'new' },
            { type: 'delete', text: 'old' },
        ])
            .map(segment => segment.text)
            .join('')
        expect(shown).toBe('new old')
    })
})
