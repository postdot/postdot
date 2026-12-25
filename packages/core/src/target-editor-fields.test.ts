import { describe, expect, test } from 'bun:test'

import {
    applyTargetFieldValues,
    collectTargetEditorFields,
    decodeTargetEnumValue,
    encodeTargetEnumValue,
    initialOptionalObjectValue,
    initialPollValue,
    isChannelOptionField,
    mediaAccessibilityRule,
    readTargetField,
    unsetTargetFieldValue,
    updateTargetField,
    validatePollValue,
    validateTargetFields,
    validationField,
} from './target-editor-fields'

const pollProfile = {
    id: 'social',
    version: 1,
    profileHash: 'sha256:social-v1',
    schemaHash: 'sha256:social-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: { type: 'string', minLength: 1, maxLength: 500 },
            media: {
                type: 'array',
                maxItems: 4,
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string', minLength: 1 },
                        accessibilityText: { type: 'string', minLength: 1, maxLength: 1500 },
                    },
                    required: ['assetId', 'accessibilityText'],
                    additionalProperties: false,
                },
            },
            visibility: { enum: ['public', 'unlisted', 'private'] },
            sensitive: { type: 'boolean' },
            spoilerText: { type: 'string', minLength: 1, maxLength: 120 },
            tags: {
                type: 'array',
                minItems: 1,
                maxItems: 4,
                items: { type: 'string', minLength: 1, maxLength: 30 },
            },
            priority: { type: 'integer', minimum: 1, maximum: 5 },
            poll: {
                type: 'object',
                properties: {
                    options: {
                        type: 'array',
                        minItems: 2,
                        maxItems: 4,
                        uniqueItems: true,
                        items: { type: 'string', minLength: 1, maxLength: 3000, pattern: '\\S' },
                    },
                    expiresIn: { type: 'integer', minimum: 300, maximum: 2629746 },
                    multiple: { type: 'boolean' },
                    hideTotals: { type: 'boolean' },
                },
                required: ['options', 'expiresIn'],
                additionalProperties: false,
            },
            external: {
                type: 'object',
                title: 'Link card',
                properties: {
                    uri: { type: 'string', maxLength: 2048, pattern: '^https?://' },
                    title: { type: 'string', minLength: 1, maxLength: 300 },
                    description: { type: 'string', maxLength: 1000 },
                },
                required: ['uri', 'title', 'description'],
                additionalProperties: false,
            },
            quoteUrl: { type: 'string', title: 'Post to quote', minLength: 1, maxLength: 2048 },
        },
        required: ['text', 'media', 'visibility'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'text', semantic: 'primary_text', path: '/text' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
    ],
    capabilities: {
        revision: 'social-v1',
        textFields: [{ bindingId: 'text', acceptedSourceFormats: ['plain_text'], maxLength: 500 }],
        mediaFields: [
            {
                bindingId: 'media',
                families: ['image'],
                mimeTypes: ['image/jpeg'],
                maxItems: 4,
                accessibilityTextRequired: true,
            },
        ],
        relations: [],
    },
    execution: { kind: 'manual' },
} as const

describe('collectTargetEditorFields', () => {
    test('projects scalar, enum, boolean, list, poll and optional object fields from schema', () => {
        const fields = collectTargetEditorFields(pollProfile, { groupOptionalObjects: true })
        const byPath = new Map(fields.map(field => [field.path, field]))

        expect(byPath.get('/visibility')).toEqual(
            expect.objectContaining({
                kind: 'enum',
                required: true,
                enumValues: ['public', 'unlisted', 'private'],
            })
        )
        expect(byPath.get('/sensitive')).toEqual(
            expect.objectContaining({ kind: 'boolean', required: false })
        )
        expect(byPath.get('/tags')).toEqual(
            expect.objectContaining({
                kind: 'string-list',
                minItems: 1,
                maxItems: 4,
                minLength: 1,
                maxLength: 30,
            })
        )
        expect(byPath.get('/priority')).toEqual(
            expect.objectContaining({
                kind: 'number',
                schemaType: 'integer',
                minimum: 1,
                maximum: 5,
            })
        )
        expect(byPath.get('/poll')?.kind).toBe('poll')
        expect(byPath.get('/poll')?.pollSpec).toEqual(
            expect.objectContaining({
                optionsKey: 'options',
                minOptions: 2,
                maxOptions: 4,
                maxOptionLength: 50,
                uniqueOptions: true,
                durationKey: 'expiresIn',
                durationUnit: 'seconds',
                durationRequired: true,
                multipleKey: 'multiple',
                hideTotalsKey: 'hideTotals',
                excludesMedia: true,
            })
        )
        expect(byPath.get('/external')?.kind).toBe('object')
        expect(byPath.get('/external')?.objectFields?.map(field => field.path)).toEqual([
            '/external/uri',
            '/external/title',
            '/external/description',
        ])
    })

    test('derives poll specs with question, answers and hours duration from schema', () => {
        const fields = collectTargetEditorFields(
            {
                contentSchema: {
                    type: 'object',
                    properties: {
                        text: { type: 'string' },
                        poll: {
                            type: 'object',
                            properties: {
                                question: { type: 'string', minLength: 1, maxLength: 300 },
                                answers: {
                                    type: 'array',
                                    minItems: 1,
                                    maxItems: 10,
                                    items: { type: 'string', minLength: 1, maxLength: 55 },
                                },
                                durationHours: { type: 'number', minimum: 1, maximum: 768 },
                                allowMultiselect: { type: 'boolean' },
                            },
                            required: ['question', 'answers', 'durationHours'],
                        },
                    },
                },
            },
            { groupOptionalObjects: true }
        )
        const poll = fields.find(field => field.path === '/poll')
        expect(poll?.kind).toBe('poll')
        expect(poll?.pollSpec).toEqual(
            expect.objectContaining({
                questionKey: 'question',
                maxQuestionLength: 300,
                optionsKey: 'answers',
                minOptions: 1,
                maxOptions: 10,
                maxOptionLength: 55,
                durationKey: 'durationHours',
                durationUnit: 'hours',
                durationRequired: true,
                defaultDuration: 24,
                multipleKey: 'allowMultiselect',
                hideTotalsKey: null,
            })
        )
    })

    test('identifies channel options while excluding primary text, media and thread', () => {
        const fields = collectTargetEditorFields(pollProfile, { groupOptionalObjects: true })
        const options = fields.filter(field => isChannelOptionField(field))
        expect(options.map(field => field.path)).toEqual([
            '/visibility',
            '/sensitive',
            '/spoilerText',
            '/tags',
            '/priority',
            '/poll',
            '/external',
            '/quoteUrl',
        ])
    })
})

describe('mediaAccessibilityRule', () => {
    test('reads required flag, maxLength and item paths from profile', () => {
        expect(mediaAccessibilityRule(pollProfile)).toEqual({
            supported: true,
            required: true,
            maxLength: 1500,
            assetIdPath: '/assetId',
            accessibilityTextPath: '/accessibilityText',
        })
        expect(
            mediaAccessibilityRule({
                fieldBindings: [
                    {
                        id: 'media',
                        semantic: 'ordered_media',
                        path: '/media',
                        item: { assetIdPath: '/assetId' },
                    },
                ],
            })
        ).toEqual({
            supported: false,
            required: false,
            maxLength: null,
            assetIdPath: '/assetId',
            accessibilityTextPath: null,
        })
    })
})

describe('target value updates and validation', () => {
    test('reads, updates, deletes and applies JSON pointer field overrides', () => {
        const updated = applyTargetFieldValues(
            { text: 'Hello', visibility: 'public', extra: 'keep' },
            { '/visibility': 'unlisted', '/sensitive': true, '/extra': undefined }
        )
        expect(updated).toEqual({ text: 'Hello', visibility: 'unlisted', sensitive: true })
        expect(readTargetField(updated, '/visibility')).toBe('unlisted')
        expect(updateTargetField(updated, '/sensitive', undefined)).toEqual({
            text: 'Hello',
            visibility: 'unlisted',
        })
        expect(decodeTargetEnumValue(encodeTargetEnumValue('public'), ['public'])).toBe('public')
        expect(decodeTargetEnumValue(unsetTargetFieldValue, ['public'])).toBeUndefined()
    })

    test('reports missing required fields, invalid quotes, poll errors and missing media alt text', () => {
        const issues = validateTargetFields(pollProfile, {
            text: 'Hello',
            media: [{ assetId: 'asset-1' }],
            quoteUrl: 'http://insecure.example/post',
            poll: { options: ['Yes', 'Yes'], expiresIn: 86400 },
        })
        expect(issues.some(issue => issue.path === '/visibility' && issue.missingRequired)).toBe(
            true
        )
        expect(issues.some(issue => issue.path === '/quoteUrl')).toBe(true)
        expect(issues.some(issue => issue.path === '/poll')).toBe(true)
        expect(
            issues.some(
                issue => issue.code === 'media.accessibility_text_required' && issue.missingRequired
            )
        ).toBe(true)
    })

    test('accepts valid target content with alt text and valid optional object', () => {
        const fields = collectTargetEditorFields(pollProfile, { groupOptionalObjects: true })
        const externalField = fields.find(field => field.path === '/external')!
        const external = initialOptionalObjectValue(
            externalField.objectFields!,
            'Check https://postdot.example/release.'
        )
        expect(external).toEqual({
            uri: 'https://postdot.example/release',
            title: 'postdot.example',
            description: '',
        })
        const issues = validateTargetFields(
            pollProfile,
            {
                text: 'Hello',
                media: [{ assetId: 'asset-1', accessibilityText: 'Release screenshot' }],
                visibility: 'public',
                external,
            },
            fields
        )
        expect(issues).toEqual([])
    })

    test('initializes and validates poll drafts from spec', () => {
        const fields = collectTargetEditorFields(pollProfile, { groupOptionalObjects: true })
        const spec = fields.find(field => field.path === '/poll')!.pollSpec!
        const draft = initialPollValue(spec)
        expect(draft).toEqual({
            options: ['', ''],
            expiresIn: 86400,
            multiple: false,
            hideTotals: false,
        })
        expect(validatePollValue(spec, draft, 0)?.code).toBe('poll.option_blank')
        expect(validatePollValue(spec, { ...draft, options: ['Tea', 'Coffee'] }, 1)?.code).toBe(
            'poll.media_conflict'
        )
        expect(validatePollValue(spec, { ...draft, options: ['Tea', 'Coffee'] }, 0)).toBeNull()
    })

    test('matches validation issues on pointer boundaries', () => {
        const fields = collectTargetEditorFields(pollProfile, { groupOptionalObjects: true })
        expect(validationField(fields, { path: '/media/0/accessibilityText' })?.path).toBe('/media')
        expect(validationField(fields, { path: '/textExtra' })).toBeUndefined()
    })
})
