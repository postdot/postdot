import { describe, expect, test } from 'bun:test'

import { listMastodonCustomEmoji, searchMastodonAccounts } from './index'

describe('listMastodonCustomEmoji', () => {
    test('reads the instance custom emoji with categories and picker visibility', async () => {
        const requests: { url: string; init?: RequestInit }[] = []
        const result = await listMastodonCustomEmoji({
            baseUrl: 'https://social.example',
            accessToken: 'token-123',
            fetcher: async (input, init) => {
                requests.push({ url: input instanceof Request ? input.url : String(input), init })
                return Response.json([
                    {
                        shortcode: 'blobcat',
                        url: 'https://social.example/emoji/blobcat.gif',
                        static_url: 'https://social.example/emoji/blobcat.png',
                        visible_in_picker: true,
                        category: 'Cats',
                    },
                    {
                        shortcode: 'hidden',
                        url: 'https://social.example/emoji/hidden.png',
                        static_url: 'https://social.example/emoji/hidden.png',
                        visible_in_picker: false,
                    },
                    { shortcode: 'broken' },
                ])
            },
        })
        expect(result.kind).toBe('success')
        if (result.kind !== 'success') return
        expect(result.emojis).toEqual([
            {
                shortcode: 'blobcat',
                imageUrl: 'https://social.example/emoji/blobcat.gif',
                staticImageUrl: 'https://social.example/emoji/blobcat.png',
                category: 'Cats',
                visibleInPicker: true,
            },
            {
                shortcode: 'hidden',
                imageUrl: 'https://social.example/emoji/hidden.png',
                staticImageUrl: 'https://social.example/emoji/hidden.png',
                category: null,
                visibleInPicker: false,
            },
        ])
        expect(requests[0]?.url).toBe('https://social.example/api/v1/custom_emojis')
        const headers = new Headers(requests[0]?.init?.headers)
        expect(headers.get('authorization')).toBe('Bearer token-123')
    })

    test('omits the authorization header without a token and fails closed on errors', async () => {
        const requests: { url: string; init?: RequestInit }[] = []
        const ok = await listMastodonCustomEmoji({
            baseUrl: 'https://social.example',
            fetcher: async (input, init) => {
                requests.push({ url: input instanceof Request ? input.url : String(input), init })
                return Response.json([])
            },
        })
        expect(ok.kind).toBe('success')
        expect(new Headers(requests[0]?.init?.headers).get('authorization')).toBeNull()

        const denied = await listMastodonCustomEmoji({
            baseUrl: 'https://social.example',
            fetcher: async () => new Response('', { status: 401 }),
        })
        expect(denied).toEqual({ kind: 'failure', status: 401 })

        const malformed = await listMastodonCustomEmoji({
            baseUrl: 'https://social.example',
            fetcher: async () => Response.json({ error: 'nope' }),
        })
        expect(malformed.kind).toBe('failure')

        const network = await listMastodonCustomEmoji({
            baseUrl: 'https://social.example',
            fetcher: async () => {
                throw new Error('connection refused')
            },
        })
        expect(network).toEqual({ kind: 'failure', status: null })
    })
})

describe('searchMastodonAccounts', () => {
    test('searches known accounts without resolving and formats the mention acct', async () => {
        const requests: { url: string; init?: RequestInit }[] = []
        const result = await searchMastodonAccounts({
            baseUrl: 'https://social.example',
            accessToken: 'token-123',
            query: 'alice',
            limit: 5,
            fetcher: async (input, init) => {
                requests.push({ url: input instanceof Request ? input.url : String(input), init })
                return Response.json({
                    accounts: [
                        {
                            id: '1',
                            acct: 'alice',
                            display_name: 'Alice',
                            avatar: 'https://social.example/avatars/alice.png',
                            url: 'https://social.example/@alice',
                        },
                        {
                            id: '2',
                            acct: 'bob@remote.example',
                            display_name: '',
                            avatar: 'https://social.example/avatars/bob.png',
                            url: 'https://social.example/@bob@remote.example',
                        },
                        { id: '3' },
                    ],
                    statuses: [],
                    hashtags: [],
                })
            },
        })
        expect(result.kind).toBe('success')
        if (result.kind !== 'success') return
        expect(result.accounts).toEqual([
            {
                id: '1',
                acct: 'alice',
                displayName: 'Alice',
                avatarUrl: 'https://social.example/avatars/alice.png',
                profileUrl: 'https://social.example/@alice',
            },
            {
                id: '2',
                acct: 'bob@remote.example',
                displayName: 'bob@remote.example',
                avatarUrl: 'https://social.example/avatars/bob.png',
                profileUrl: 'https://social.example/@bob@remote.example',
            },
        ])
        const url = new URL(requests[0]!.url)
        expect(url.pathname).toBe('/api/v2/search')
        expect(url.searchParams.get('type')).toBe('accounts')
        expect(url.searchParams.get('resolve')).toBe('false')
        expect(url.searchParams.get('q')).toBe('alice')
        expect(url.searchParams.get('limit')).toBe('5')
        expect(new Headers(requests[0]?.init?.headers).get('authorization')).toBe(
            'Bearer token-123'
        )
    })

    test('bounds the limit and fails closed on provider errors', async () => {
        const seen: string[] = []
        const fetcher = async (input: string | URL | Request) => {
            seen.push(input instanceof Request ? input.url : String(input))
            return Response.json({ accounts: [] })
        }
        await searchMastodonAccounts({
            baseUrl: 'https://social.example',
            accessToken: 'token',
            query: 'a',
            limit: 100,
            fetcher,
        })
        expect(new URL(seen[0]!).searchParams.get('limit')).toBe('20')
        await searchMastodonAccounts({
            baseUrl: 'https://social.example',
            accessToken: 'token',
            query: 'a',
            limit: 0,
            fetcher,
        })
        expect(new URL(seen[1]!).searchParams.get('limit')).toBe('8')

        const empty = await searchMastodonAccounts({
            baseUrl: 'https://social.example',
            accessToken: 'token',
            query: '   ',
            fetcher,
        })
        expect(empty).toEqual({ kind: 'success', accounts: [] })
        expect(seen.length).toBe(2)

        const denied = await searchMastodonAccounts({
            baseUrl: 'https://social.example',
            accessToken: 'token',
            query: 'alice',
            fetcher: async () => new Response('', { status: 403 }),
        })
        expect(denied).toEqual({ kind: 'failure', status: 403 })
    })
})
