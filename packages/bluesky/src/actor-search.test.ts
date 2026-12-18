import { describe, expect, test } from 'bun:test'

import { searchBlueskyActorsTypeahead } from './actor-search'

describe('searchBlueskyActorsTypeahead', () => {
    test('queries the public AppView typeahead and reads handles for mentions', async () => {
        const requests: { url: string; init?: RequestInit }[] = []
        const result = await searchBlueskyActorsTypeahead({
            query: 'alice',
            limit: 5,
            fetcher: async (input, init) => {
                requests.push({ url: input instanceof Request ? input.url : String(input), init })
                return Response.json({
                    actors: [
                        {
                            did: 'did:plc:alice',
                            handle: 'alice.bsky.social',
                            displayName: 'Alice',
                            avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:alice/1',
                        },
                        {
                            did: 'did:plc:bob',
                            handle: 'bob.example.com',
                            displayName: '',
                            avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:bob/1',
                        },
                        { did: 'did:plc:broken' },
                    ],
                })
            },
        })
        expect(result.kind).toBe('success')
        if (result.kind !== 'success') return
        expect(result.actors).toEqual([
            {
                did: 'did:plc:alice',
                handle: 'alice.bsky.social',
                displayName: 'Alice',
                avatarUrl: 'https://cdn.bsky.app/img/avatar/plain/did:plc:alice/1',
            },
            {
                did: 'did:plc:bob',
                handle: 'bob.example.com',
                displayName: 'bob.example.com',
                avatarUrl: 'https://cdn.bsky.app/img/avatar/plain/did:plc:bob/1',
            },
        ])
        const url = new URL(requests[0]!.url)
        expect(url.origin).toBe('https://public.api.bsky.app')
        expect(url.pathname).toBe('/xrpc/app.bsky.actor.searchActorsTypeahead')
        expect(url.searchParams.get('q')).toBe('alice')
        expect(url.searchParams.get('limit')).toBe('5')
        expect(new Headers(requests[0]?.init?.headers).get('authorization')).toBeNull()
    })

    test('bounds the limit, skips empty queries and fails closed on errors', async () => {
        const seen: string[] = []
        const fetcher = async (input: string | URL | Request) => {
            seen.push(input instanceof Request ? input.url : String(input))
            return Response.json({ actors: [] })
        }
        await searchBlueskyActorsTypeahead({ query: 'a', limit: 100, fetcher })
        expect(new URL(seen[0]!).searchParams.get('limit')).toBe('20')
        await searchBlueskyActorsTypeahead({ query: 'a', limit: -3, fetcher })
        expect(new URL(seen[1]!).searchParams.get('limit')).toBe('8')

        const empty = await searchBlueskyActorsTypeahead({ query: '  ', fetcher })
        expect(empty).toEqual({ kind: 'success', actors: [] })
        expect(seen.length).toBe(2)

        const denied = await searchBlueskyActorsTypeahead({
            query: 'alice',
            fetcher: async () => new Response('', { status: 429 }),
        })
        expect(denied).toEqual({ kind: 'failure', status: 429 })

        const network = await searchBlueskyActorsTypeahead({
            query: 'alice',
            fetcher: async () => {
                throw new Error('connection refused')
            },
        })
        expect(network).toEqual({ kind: 'failure', status: null })
    })
})
