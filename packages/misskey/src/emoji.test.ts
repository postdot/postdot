import { describe, expect, test } from 'bun:test'

import { listMisskeyCustomEmoji } from './emoji'

describe('listMisskeyCustomEmoji', () => {
    test('posts to the emojis endpoint and reads names, images and categories', async () => {
        const requests: { url: string; init?: RequestInit }[] = []
        const result = await listMisskeyCustomEmoji({
            siteUrl: 'https://misskey.example',
            fetcher: async (input, init) => {
                requests.push({ url: input instanceof Request ? input.url : String(input), init })
                return Response.json([
                    {
                        id: 'a1',
                        name: 'blobcat',
                        url: 'https://misskey.example/emoji/blobcat.gif',
                        category: 'Cats',
                        aliases: ['cat'],
                    },
                    {
                        id: 'a2',
                        name: 'plain',
                        url: 'https://misskey.example/emoji/plain.png',
                        category: null,
                    },
                    { id: 'a3', name: 'broken' },
                ])
            },
        })
        expect(result.kind).toBe('success')
        if (result.kind !== 'success') return
        expect(result.emojis).toEqual([
            {
                name: 'blobcat',
                imageUrl: 'https://misskey.example/emoji/blobcat.gif',
                category: 'Cats',
            },
            { name: 'plain', imageUrl: 'https://misskey.example/emoji/plain.png', category: null },
        ])
        expect(requests[0]?.url).toBe('https://misskey.example/api/emojis')
        expect(requests[0]?.init?.method).toBe('POST')
        expect(requests[0]?.init?.body).toBe('{}')
    })

    test('fails closed on provider errors and malformed payloads', async () => {
        const denied = await listMisskeyCustomEmoji({
            siteUrl: 'https://misskey.example',
            fetcher: async () => new Response('', { status: 502 }),
        })
        expect(denied).toEqual({ kind: 'failure', status: 502 })

        const malformed = await listMisskeyCustomEmoji({
            siteUrl: 'https://misskey.example',
            fetcher: async () => Response.json({ error: { code: 'INTERNAL_ERROR' } }),
        })
        expect(malformed.kind).toBe('failure')

        const network = await listMisskeyCustomEmoji({
            siteUrl: 'https://misskey.example',
            fetcher: async () => {
                throw new Error('connection refused')
            },
        })
        expect(network).toEqual({ kind: 'failure', status: null })
    })
})
