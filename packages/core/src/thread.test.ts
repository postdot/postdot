import { describe, expect, it } from 'bun:test'

import { ChannelProfileCompiler, type ChannelProfileDefinition, type JsonSchema } from './index'
import { createManualChannelProfile } from './profile-presets'
import { extractTargetMediaReferences, omitTargetMediaAssets } from './target-content'
import { readThreadContinuations, withThreadAuthoring } from './thread'

/** A native execution contract whose media field takes two images, as a provider declares it. */
function threadProfile(): ChannelProfileDefinition {
    return {
        ...createManualChannelProfile(),
        id: 'thread-post',
        contentSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', minLength: 1, maxLength: 280 },
                media: {
                    type: 'array',
                    maxItems: 2,
                    items: {
                        type: 'object',
                        properties: {
                            assetId: { type: 'string', minLength: 1 },
                            accessibilityText: { type: 'string', minLength: 1, maxLength: 12 },
                        },
                        required: ['assetId'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['text'],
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
            revision: 'thread-post-v1',
            textFields: [
                { bindingId: 'text', acceptedSourceFormats: ['plain_text'], maxLength: 280 },
            ],
            mediaFields: [
                {
                    bindingId: 'media',
                    families: ['image'],
                    mimeTypes: ['image/png'],
                    maxItems: 2,
                },
            ],
            relations: [],
        },
        execution: { kind: 'built_in', contractId: 'thread-post', revision: 'post-v1' },
    }
}

const threaded = withThreadAuthoring(threadProfile(), 'post-v2', 280)

function compiled(profile: ChannelProfileDefinition) {
    const result = new ChannelProfileCompiler().compile(profile)
    if (!result.ok) throw new Error('The profile did not compile')
    return result.value
}

describe('per-message thread media', () => {
    it('gives every continuation the media rules its own provider package declares', () => {
        const schema = threaded.contentSchema as JsonSchema
        const properties = schema.properties as Record<string, JsonSchema>
        const thread = properties.thread!
        const item = (thread.items ?? {}) as JsonSchema
        const itemProperties = item.properties as Record<string, JsonSchema>

        // The provider's own limits, read from its media field rather than restated here.
        expect(itemProperties.media!.maxItems).toBe(2)
        expect(((itemProperties.media!.items ?? {}) as JsonSchema).properties).toMatchObject({
            accessibilityText: { maxLength: 12 },
        })
        // A message still needs its text only, so a thread written before this change validates.
        expect(item.required).toEqual(['text'])
        expect(item.additionalProperties).toBe(false)
    })

    it('accepts a continuation with its own media and refuses one past its own limit', () => {
        const profile = compiled(threaded)
        const content = {
            text: 'First',
            media: [],
            thread: [
                { text: 'Second', media: [{ assetId: 'asset-1', accessibilityText: 'A photo' }] },
                { text: 'Third' },
            ],
        }
        expect(profile.validate(content).ok).toBe(true)
        expect(
            profile.validate({
                ...content,
                thread: [
                    {
                        text: 'Second',
                        media: [{ assetId: 'asset-1' }, { assetId: 'asset-2' }, { assetId: '3' }],
                    },
                ],
            }).issues
        ).toContainEqual(expect.objectContaining({ path: '/thread/0/media', severity: 'error' }))
    })

    it('reads each message with its own media and keeps media-free threads unchanged', () => {
        expect(
            readThreadContinuations({ thread: [{ text: 'Second' }, { text: 'Third' }] })
        ).toEqual([
            { text: 'Second', media: [] },
            { text: 'Third', media: [] },
        ])
        expect(
            readThreadContinuations({
                thread: [
                    {
                        text: 'Second',
                        media: [{ assetId: 'asset-1', accessibilityText: 'A photo' }],
                    },
                ],
            })
        ).toEqual([
            { text: 'Second', media: [{ assetId: 'asset-1', accessibilityText: 'A photo' }] },
        ])
        expect(readThreadContinuations({ thread: [{ text: 'Second', media: [] }] })).toEqual([
            { text: 'Second', media: [] },
        ])
    })

    it('refuses a message whose attachments are not a list of asset identities', () => {
        for (const thread of [
            [{ text: 'Second', media: 'asset-1' }],
            [{ text: 'Second', media: [{ accessibilityText: 'No asset' }] }],
            [{ text: 'Second', media: [{ assetId: ' ' }] }],
            [{ text: 'Second', media: [{ assetId: 'asset-1', accessibilityText: ' ' }] }],
            [{ text: 'Second', media: [{ assetId: 'asset-1', role: 'cover' }] }],
            [{ text: 'Second', media: [{ assetId: 'asset-1' }], poll: {} }],
        ])
            expect(readThreadContinuations({ thread })).toBeNull()
    })
})

describe('thread media references', () => {
    it('lists the first message’s media, then each continuation’s own, by content path', () => {
        const references = extractTargetMediaReferences(threaded, {
            text: 'First',
            media: [{ assetId: 'root-1' }],
            thread: [
                { text: 'Second', media: [{ assetId: 'part-1', accessibilityText: 'A photo' }] },
                { text: 'Third' },
                { text: 'Fourth', media: [{ assetId: 'part-2' }] },
            ],
        })

        expect(references).toEqual([
            {
                bindingId: 'media',
                itemIndex: 0,
                contentPath: '/media/0',
                assetId: 'root-1',
                accessibilityText: null,
                role: null,
                threadPosition: null,
            },
            {
                bindingId: 'media',
                itemIndex: 0,
                contentPath: '/thread/0/media/0',
                assetId: 'part-1',
                accessibilityText: 'A photo',
                role: null,
                threadPosition: 0,
            },
            {
                bindingId: 'media',
                itemIndex: 0,
                contentPath: '/thread/2/media/0',
                assetId: 'part-2',
                accessibilityText: null,
                role: null,
                threadPosition: 2,
            },
        ])
    })

    it('drops an attachment that expired from the message that carried it', () => {
        const content = {
            text: 'First',
            media: [{ assetId: 'root-1' }],
            thread: [
                { text: 'Second', media: [{ assetId: 'gone' }] },
                { text: 'Third', media: [{ assetId: 'kept' }] },
            ],
        }

        expect(omitTargetMediaAssets(threaded, content, new Set(['gone']))).toEqual({
            text: 'First',
            media: [{ assetId: 'root-1' }],
            thread: [
                { text: 'Second', media: [] },
                { text: 'Third', media: [{ assetId: 'kept' }] },
            ],
        })
        expect(omitTargetMediaAssets(threaded, content, new Set())).toBe(content)
    })
})
