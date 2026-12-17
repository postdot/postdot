import { describe, expect, test } from 'bun:test'

import {
    ChannelProfileCompiler,
    contentExclusions,
    countGraphemes,
    type ChannelProfileDefinition,
    type MediaFamily,
    validateTargetContent,
} from './index'

/** A microblog shape with the limits a destination declares, mirroring a built-in profile. */
function profile(overrides: {
    maxGraphemes?: number
    maxLength?: number
    maxWeightedLength?: number
    maxItems?: number
    families?: readonly MediaFamily[]
}): ChannelProfileDefinition {
    return {
        id: 'test-microblog',
        version: 1,
        profileHash: 'sha256:test-microblog-v1',
        schemaHash: 'sha256:test-microblog-schema-v1',
        origin: 'built_in',
        contentSchema: {
            type: 'object',
            properties: {
                body: {
                    type: 'string',
                    minLength: 1,
                    maxLength: overrides.maxLength ?? 10_000,
                },
                media: {
                    type: 'array',
                    maxItems: overrides.maxItems ?? 4,
                    items: {
                        type: 'object',
                        properties: { assetId: { type: 'string', minLength: 1 } },
                        required: ['assetId'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['body', 'media'],
            additionalProperties: false,
        },
        fieldBindings: [
            { id: 'body', semantic: 'primary_text', path: '/body' },
            {
                id: 'media',
                semantic: 'ordered_media',
                path: '/media',
                item: { assetIdPath: '/assetId' },
            },
        ],
        capabilities: {
            revision: 'test-microblog-v1',
            textFields: [
                {
                    bindingId: 'body',
                    acceptedSourceFormats: ['plain_text'],
                    maxLength: overrides.maxLength ?? 10_000,
                    ...(overrides.maxGraphemes === undefined
                        ? {}
                        : { maxGraphemes: overrides.maxGraphemes }),
                    ...(overrides.maxWeightedLength === undefined
                        ? {}
                        : {
                              maxWeightedLength: overrides.maxWeightedLength,
                              weightedLengthAlgorithm: 'test-weighting',
                          }),
                },
            ],
            mediaFields: [
                {
                    bindingId: 'media',
                    families: overrides.families ?? ['image'],
                    mimeTypes: ['image/jpeg', 'image/png', 'video/mp4'],
                    maxItems: overrides.maxItems ?? 4,
                },
            ],
            relations: [],
        },
        execution: { kind: 'built_in', contractId: 'test-microblog', revision: 'v1' },
    }
}

function media(count: number) {
    return Array.from({ length: count }, (_, index) => ({ assetId: `asset-${index}` }))
}

describe('what a destination will not publish', () => {
    test('says nothing when everything fits', () => {
        const target = profile({ maxGraphemes: 300, maxItems: 4 })
        expect(contentExclusions(target, { body: 'Hello', media: media(2) })).toEqual([])
    })

    test('names the graphemes past a grapheme limit', () => {
        const target = profile({ maxGraphemes: 10 })
        // Four joined emoji are four characters, so they fit a limit of ten.
        expect(contentExclusions(target, { body: '👨‍👩‍👧‍👦'.repeat(4), media: [] })).toEqual([])

        expect(contentExclusions(target, { body: '👨‍👩‍👧‍👦'.repeat(11), media: [] })).toEqual([
            {
                kind: 'text_over_limit',
                bindingId: 'body',
                path: '/body',
                unit: 'graphemes',
                count: 11,
                limit: 10,
            },
        ])
    })

    test('counts a weighted limit with the destination own counter', () => {
        const target = profile({ maxWeightedLength: 280 })
        const weighted = (text: string) => Array.from(text).length * 2
        expect(
            contentExclusions(
                target,
                { body: '日'.repeat(150), media: [] },
                { weighted: { 'test-weighting': weighted } }
            )
        ).toMatchObject([{ kind: 'text_over_limit', unit: 'weighted', count: 300, limit: 280 }])

        // Without the destination's counter, the field is read at its schema limit instead,
        // which is the limit the publish validation applies on its own.
        expect(contentExclusions(target, { body: '日'.repeat(150), media: [] })).toEqual([])
        expect(contentExclusions(target, { body: '日'.repeat(10_001), media: [] })).toMatchObject([
            { kind: 'text_over_limit', unit: 'code_units', limit: 10_000 },
        ])
    })

    test('names the images past the media limit', () => {
        const target = profile({ maxItems: 4 })
        expect(contentExclusions(target, { body: 'Hello', media: media(6) })).toEqual([
            {
                kind: 'media_over_limit',
                bindingId: 'media',
                path: '/media',
                count: 6,
                limit: 4,
                dropped: 2,
                threadPosition: null,
            },
        ])
    })

    test('names media in a family the destination does not accept', () => {
        const target = profile({ families: ['image'] })
        const families = new Map<string, MediaFamily>([
            ['asset-0', 'image'],
            ['asset-1', 'video'],
        ])
        expect(
            contentExclusions(
                target,
                { body: 'Hello', media: media(2) },
                { assets: { familyFor: id => families.get(id) ?? null } }
            )
        ).toEqual([
            {
                kind: 'media_unsupported',
                bindingId: 'media',
                path: '/media',
                dropped: 1,
                families: ['image'],
                threadPosition: null,
            },
        ])
    })

    test('judges each thread message on its own attachments', () => {
        const target = profile({ maxItems: 2 })
        const content = {
            body: 'Hello',
            media: media(2),
            thread: [
                { text: 'Second', media: media(3) },
                { text: 'Third', media: media(2) },
            ],
        }
        expect(contentExclusions(target, content)).toEqual([
            {
                kind: 'media_over_limit',
                bindingId: 'media',
                path: '/thread/0/media',
                count: 3,
                limit: 2,
                dropped: 1,
                threadPosition: 0,
            },
        ])
    })
})

describe('the preview reading and the publish refusal', () => {
    const compile = (target: ChannelProfileDefinition) => {
        const compiled = new ChannelProfileCompiler().compile(target)
        if (!compiled.ok) throw new Error('The test profile does not compile')
        return compiled.value
    }

    test('refuses exactly the text the preview says is past the limit', () => {
        const target = profile({ maxGraphemes: 10 })
        const compiled = compile(target)
        const fits = { body: 'a'.repeat(10), media: [] }
        expect(contentExclusions(target, fits)).toEqual([])
        expect(validateTargetContent(target, fits).ok).toBe(true)
        expect(compiled.validate(fits).ok).toBe(true)

        const over = { body: 'a'.repeat(11), media: [] }
        expect(contentExclusions(target, over)).toHaveLength(1)
        expect(validateTargetContent(target, over).ok).toBe(false)
        expect(compiled.validate(over).issues).toContainEqual(
            expect.objectContaining({ path: '/body', code: 'content.grapheme_limit' })
        )
    })

    test('refuses exactly the media count the preview says will not publish', () => {
        const target = profile({ maxItems: 2 })
        const compiled = compile(target)
        expect(validateTargetContent(target, { body: 'Hello', media: media(2) }).ok).toBe(true)
        expect(contentExclusions(target, { body: 'Hello', media: media(2) })).toEqual([])

        const over = { body: 'Hello', media: media(3) }
        expect(contentExclusions(target, over)).toMatchObject([{ kind: 'media_over_limit' }])
        expect(validateTargetContent(target, over).ok).toBe(false)
        expect(compiled.validate(over).issues).toContainEqual(
            expect.objectContaining({ path: '/media', code: 'schema.maxItems' })
        )
    })

    test('counts the same text the publish validation counts', () => {
        const target = profile({ maxGraphemes: 5 })
        const compiled = compile(target)
        // Five joined emoji are five characters, not five code points and not forty units.
        const fits = { body: '👨‍👩‍👧‍👦'.repeat(5), media: [] }
        expect(countGraphemes(fits.body)).toBe(5)
        expect(contentExclusions(target, fits)).toEqual([])
        expect(validateTargetContent(target, fits).ok).toBe(true)
        expect(compiled.validate(fits).ok).toBe(true)

        const over = { body: '👨‍👩‍👧‍👦'.repeat(6), media: [] }
        expect(contentExclusions(target, over)).toHaveLength(1)
        expect(compiled.validate(over).ok).toBe(false)
    })
})
