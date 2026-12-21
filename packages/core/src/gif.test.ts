import { describe, expect, test } from 'bun:test'

import { Check } from 'typebox/value'

import type { ChannelProfileDefinition } from './channel-profile'
import {
    appendGifLink,
    applyGifToTargetContent,
    decideGifDelivery,
    defaultGifProvider,
    gifLinkRenders,
    gifProviderAttribution,
    gifReferenceSchema,
    gifProviders,
    type GifReference,
} from './gif'
import { adaptSourceContentToProfile } from './target-content'

describe('GIF delivery decision', () => {
    test('a platform that animates a linked GIF receives the link, whatever the channel opted into', () => {
        expect(decideGifDelivery({ providerId: 'bluesky', reuploadEnabled: false })).toEqual({
            delivery: 'link',
        })
        expect(decideGifDelivery({ providerId: 'discord', reuploadEnabled: true })).toEqual({
            delivery: 'link',
        })
    })

    test('a platform that needs a file gets nothing until the channel opts in', () => {
        for (const providerId of ['x', 'mastodon', 'telegram', 'linkedin']) {
            expect(decideGifDelivery({ providerId, reuploadEnabled: false })).toEqual({
                delivery: 'omitted',
                reason: 'reupload_not_enabled',
            })
            expect(decideGifDelivery({ providerId, reuploadEnabled: true })).toEqual({
                delivery: 'reupload',
            })
        }
    })

    test('an opt-in cannot conjure an upload where Postdot has no way to send the bytes', () => {
        for (const providerId of ['threads', 'facebook', 'instagram', 'youtube', '']) {
            expect(decideGifDelivery({ providerId, reuploadEnabled: true })).toEqual({
                delivery: 'omitted',
                reason: 'provider_not_supported',
            })
        }
    })

    test('a channel opting in changes nothing where a link already animates', () => {
        expect(gifLinkRenders('bluesky')).toBe(true)
        expect(gifLinkRenders('x')).toBe(false)
    })
})

describe('GIF link in post text', () => {
    test('appends the link after the text with one separating space', () => {
        expect(appendGifLink('Hello there', 'https://klipy.example/a.gif', 300)).toBe(
            'Hello there https://klipy.example/a.gif'
        )
    })

    test('writes the link alone when the post has no text yet', () => {
        expect(appendGifLink('', 'https://klipy.example/a.gif', 300)).toBe(
            'https://klipy.example/a.gif'
        )
    })

    test('refuses a link that would not fit, so the caller keeps its own text', () => {
        expect(appendGifLink('Hello', 'https://klipy.example/a.gif', 20)).toBeNull()
    })
})

const gif: GifReference = {
    provider: 'klipy',
    id: 'gif-1',
    url: 'https://klipy.example/media/abc.gif',
    title: 'A dancing cat',
    previewUrl: 'https://klipy.example/media/abc-preview.gif',
    width: 480,
    height: 270,
}

function profile(input: {
    readonly contractId: string
    readonly linkCard?: boolean
    readonly textPath?: string | null
    readonly maxLength?: number | null
}): ChannelProfileDefinition {
    const properties: Record<string, unknown> = { media: { type: 'array' } }
    if (input.linkCard === true) {
        properties.external = {
            type: 'object',
            properties: {
                uri: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
            },
            required: ['uri', 'title', 'description'],
        }
    }
    const textPath = input.textPath === undefined ? '/text' : input.textPath
    return {
        version: 1,
        profileHash: 'sha256:test',
        schemaHash: 'sha256:test',
        contentSchema: { type: 'object', properties },
        capabilities: {
            revision: 'r1',
            textFields: [
                {
                    bindingId: 'text',
                    acceptedSourceFormats: ['plain_text'],
                    maxLength: input.maxLength ?? 300,
                },
            ],
            mediaFields: [],
            relations: [],
        },
        fieldBindings:
            textPath === null ? [] : [{ id: 'text', semantic: 'primary_text', path: textPath }],
        execution: { kind: 'built_in', contractId: input.contractId, revision: 'r1' },
    } as unknown as ChannelProfileDefinition
}

describe('GIF on one channel copy', () => {
    test('a link card platform gets the address where its schema reads one', () => {
        const applied = applyGifToTargetContent({
            content: { text: 'Look', media: [] },
            profile: profile({ contractId: 'bluesky', linkCard: true }),
            gif,
            reuploadEnabled: false,
        })

        expect(applied).toEqual({
            content: {
                text: 'Look',
                media: [],
                external: {
                    uri: gif.url,
                    title: 'A dancing cat',
                    description: 'A dancing cat',
                },
            },
            delivery: 'link',
            omittedReason: null,
        })
    })

    test('a platform that unfurls links gets the address in its own post text', () => {
        const applied = applyGifToTargetContent({
            content: { text: 'Look', media: [] },
            profile: profile({ contractId: 'discord' }),
            gif,
            reuploadEnabled: false,
        })

        expect(applied.delivery).toBe('link')
        expect(applied.content).toEqual({ text: `Look ${gif.url}`, media: [] })
    })

    test('no room for the link leaves the text alone and says why', () => {
        const applied = applyGifToTargetContent({
            content: { text: 'A post that already fills the limit' },
            profile: profile({ contractId: 'discord', maxLength: 20 }),
            gif,
            reuploadEnabled: false,
        })

        expect(applied).toEqual({
            content: { text: 'A post that already fills the limit' },
            delivery: 'omitted',
            omittedReason: 'no_room',
        })
    })

    test('a file-only platform that has not opted in keeps its content untouched', () => {
        const applied = applyGifToTargetContent({
            content: { text: 'Look', media: [] },
            profile: profile({ contractId: 'x' }),
            gif,
            reuploadEnabled: false,
        })

        expect(applied).toEqual({
            content: { text: 'Look', media: [] },
            delivery: 'omitted',
            omittedReason: 'reupload_not_enabled',
        })
    })

    test('a file-only platform that opted in leaves the upload to the worker', () => {
        const applied = applyGifToTargetContent({
            content: { text: 'Look', media: [] },
            profile: profile({ contractId: 'x' }),
            gif,
            reuploadEnabled: true,
        })

        expect(applied).toEqual({
            content: { text: 'Look', media: [] },
            delivery: 'reupload',
            omittedReason: null,
        })
    })

    test('a platform Postdot cannot upload to says so rather than pretending', () => {
        const applied = applyGifToTargetContent({
            content: { text: 'Look', media: [] },
            profile: profile({ contractId: 'threads' }),
            gif,
            reuploadEnabled: true,
        })

        expect(applied.omittedReason).toBe('provider_not_supported')
    })

    test('a custom HTTP channel has no provider to re-upload through', () => {
        const custom = {
            ...profile({ contractId: 'custom' }),
            execution: { kind: 'declarative_http', endpointUrl: 'https://example.test/hook' },
        } as unknown as ChannelProfileDefinition
        const applied = applyGifToTargetContent({
            content: { text: 'Look', media: [] },
            profile: custom,
            gif,
            reuploadEnabled: true,
        })

        expect(applied.omittedReason).toBe('provider_not_supported')
    })
})

describe('GIF carried from the post into a channel copy', () => {
    test('the decision travels back so the publication can record it', () => {
        const decisions: unknown[] = []
        const adapted = adaptSourceContentToProfile(
            { body: { text: 'Look', format: 'plain_text' }, media: [], gif },
            profile({ contractId: 'x' }),
            {
                reuploadEnabled: true,
                onDecide: decision => {
                    decisions.push(decision)
                },
            }
        )

        expect(adapted).toEqual({ text: 'Look' })
        expect(decisions).toEqual([{ delivery: 'reupload', omittedReason: null }])
    })

    test('a post without a GIF decides nothing', () => {
        const decisions: unknown[] = []
        adaptSourceContentToProfile(
            { body: { text: 'Look', format: 'plain_text' }, media: [] },
            profile({ contractId: 'x' }),
            {
                reuploadEnabled: true,
                onDecide: decision => {
                    decisions.push(decision)
                },
            }
        )

        expect(decisions).toEqual([])
    })
})

describe('GIF provider model', () => {
    test('a picked GIF names the provider that served it, and nothing else', () => {
        const picked: GifReference = {
            ...gif,
            provider: 'giphy',
            url: 'https://media.giphy.example/a.gif',
            previewUrl: 'https://media.giphy.example/a-preview.gif',
        }
        expect(Check(gifReferenceSchema, picked)).toBe(true)
        expect(Check(gifReferenceSchema, { ...picked, provider: 'tenor' })).toBe(false)
    })

    test('Klipy stays the provider an installation starts on', () => {
        expect(defaultGifProvider).toBe('klipy')
        expect(gifProviders).toEqual(['klipy', 'giphy'])
    })

    test('each provider names its own search placeholder and site', () => {
        expect(gifProviderAttribution('klipy')).toMatchObject({ siteName: 'KLIPY' })
        expect(gifProviderAttribution('giphy')).toEqual({
            searchPlaceholder: 'Search GIPHY',
            siteName: 'GIPHY',
            siteUrl: 'https://giphy.com',
        })
    })
})
