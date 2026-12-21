import { describe, expect, test } from 'bun:test'

import type { NetworkControlledBinaryFetcher } from '@postdot/custom-http'

import { createGiphyClient, GiphyError, giphyLimits } from './giphy'

const apiKey = 'installation-own-key'

function entry(overrides: Record<string, unknown> = {}) {
    return {
        id: 'gif-1',
        title: '  Dancing   cat ',
        images: {
            original: {
                url: 'https://media.giphy.example/original.gif',
                width: '480',
                height: '270',
            },
            fixed_width_small: {
                url: 'https://media.giphy.example/small.gif',
                width: '100',
                height: '56',
            },
        },
        ...overrides,
    }
}

function client(fetchJson: unknown, requests: URL[] = [], status = 200, bodyTruncated = false) {
    const fetcher: NetworkControlledBinaryFetcher = async input => {
        requests.push(input instanceof URL ? input : new URL(String(input)))
        return {
            status,
            headers: {},
            body: new TextEncoder().encode(JSON.stringify(fetchJson)),
            bodyTruncated,
        }
    }
    return createGiphyClient(apiKey, { fetcher })
}

function page(entries: unknown[], pagination: unknown = { total_count: 1, count: 1, offset: 0 }) {
    return { data: entries, pagination }
}

describe('GIPHY GIF search', () => {
    test('searches with the terms the person typed and the server keeps the key', async () => {
        const requests: URL[] = []
        const result = await client(page([entry()]), requests).list({
            query: 'dancing cat',
            page: 2,
        })

        const request = requests[0]!
        expect(request.origin).toBe('https://api.giphy.com')
        expect(request.pathname).toBe('/v1/gifs/search')
        expect(request.searchParams.get('q')).toBe('dancing cat')
        expect(request.searchParams.get('limit')).toBe(String(giphyLimits.perPage))
        // GIPHY pages by offset, and Postdot pages from 1.
        expect(request.searchParams.get('offset')).toBe(String(giphyLimits.perPage))
        expect(request.searchParams.get('rating')).toBe('g')
        // The key travels in the upstream address, never in what the caller receives.
        expect(request.searchParams.get('api_key')).toBe(apiKey)
        expect(JSON.stringify(result)).not.toContain(apiKey)

        expect(result.gifs).toEqual([
            {
                provider: 'giphy',
                id: 'gif-1',
                url: 'https://media.giphy.example/original.gif',
                title: 'Dancing cat',
                previewUrl: 'https://media.giphy.example/small.gif',
                width: 480,
                height: 270,
            },
        ])
    })

    test('an empty query lists trending GIFs instead of an empty search', async () => {
        const requests: URL[] = []
        await client(page([]), requests).list({})
        expect(requests[0]!.pathname).toBe('/v1/gifs/trending')
        expect(requests[0]!.searchParams.get('q')).toBeNull()
        expect(requests[0]!.searchParams.get('offset')).toBe('0')
    })

    test('the first page asks for no offset and a clamp keeps a page inside the provider window', async () => {
        const requests: URL[] = []
        const giphy = client(page([]), requests)
        await giphy.list({ page: 0 })
        await giphy.list({ page: 10_000 })
        expect(requests[0]!.searchParams.get('offset')).toBe('0')
        expect(requests[1]!.searchParams.get('offset')).toBe(
            String((giphyLimits.maxPage - 1) * giphyLimits.perPage)
        )
    })

    test('another page is offered while the reported total is not reached', async () => {
        const first = await client(page([entry()], { total_count: 100, count: 1, offset: 0 })).list(
            { query: 'cats', page: 1 }
        )
        expect(first.hasNext).toBe(true)

        const last = await client(page([entry()], { total_count: 10, count: 1, offset: 24 })).list({
            query: 'cats',
            page: 2,
        })
        expect(last.hasNext).toBe(false)
    })

    test('without a total, a full page is the only sign that another follows', async () => {
        const full = Array.from({ length: giphyLimits.perPage }, () => entry())
        const fullPage = await client(page(full, {})).list({ query: 'cats' })
        expect(fullPage.hasNext).toBe(true)

        const shortPage = await client(page([entry()], {})).list({ query: 'cats' })
        expect(shortPage.hasNext).toBe(false)
    })

    test('drops entries without a usable file, and addresses that are not plain http', async () => {
        const result = await client(
            page([
                entry({ id: 'no-images', images: undefined }),
                entry({ id: undefined }),
                entry({
                    id: 'javascript',
                    images: { original: { url: 'javascript:alert(1)' } },
                }),
                entry({
                    id: 'credentials',
                    images: { original: { url: 'https://user:pass@media.giphy.example/a.gif' } },
                }),
                entry({
                    id: 'relative',
                    images: { original: { url: '/a.gif' } },
                }),
                entry(),
            ])
        ).list({ query: 'cats' })
        expect(result.gifs.map(gif => gif.id)).toEqual(['gif-1'])
    })

    test('falls back to the downsized animation, and previews with the full file', async () => {
        const result = await client(
            page([
                entry({
                    id: 'downsized',
                    images: {
                        downsized_large: {
                            url: 'https://media.giphy.example/downsized.gif',
                            width: '320',
                            height: '180',
                        },
                    },
                }),
                entry({
                    id: 'no-preview',
                    images: {
                        original: {
                            url: 'https://media.giphy.example/full.gif',
                            width: '20',
                            height: '10',
                        },
                        fixed_width_small: { url: 'ftp://media.giphy.example/small.gif' },
                        preview_gif: { url: 'ftp://media.giphy.example/preview.gif' },
                    },
                }),
            ])
        ).list({ query: 'cats' })
        expect(result.gifs).toEqual([
            {
                provider: 'giphy',
                id: 'downsized',
                url: 'https://media.giphy.example/downsized.gif',
                title: 'Dancing cat',
                previewUrl: 'https://media.giphy.example/downsized.gif',
                width: 320,
                height: 180,
            },
            {
                provider: 'giphy',
                id: 'no-preview',
                url: 'https://media.giphy.example/full.gif',
                title: 'Dancing cat',
                previewUrl: 'https://media.giphy.example/full.gif',
                width: 20,
                height: 10,
            },
        ])
    })

    test('a refused key reads as an authorization failure, not a silent empty list', async () => {
        for (const status of [401, 403]) {
            await expect(
                client(page([]), [], status).list({ query: 'cats' })
            ).rejects.toMatchObject({ code: 'unauthorized' })
        }
    })

    test('an exhausted limit is reported separately so a surface can ask for patience', async () => {
        const limited = client(page([]), [], 429)
        await expect(limited.list({ query: 'cats' })).rejects.toBeInstanceOf(GiphyError)
        await expect(limited.list({ query: 'cats' })).rejects.toMatchObject({
            code: 'rate_limited',
        })
    })

    test('a provider failure is unavailable, with the status but never the address', async () => {
        const error = await client(page([]), [], 500)
            .list({ query: 'cats' })
            .catch(cause => cause)
        expect(error).toBeInstanceOf(GiphyError)
        expect(error).toMatchObject({ code: 'unavailable' })
        expect(String(error.message)).toContain('500')
        expect(String(error.message)).not.toContain(apiKey)
    })

    test('an answer that is not the documented shape is a failure rather than a partial list', async () => {
        await expect(client({ data: undefined }).list({ query: 'cats' })).rejects.toMatchObject({
            code: 'invalid_response',
        })
        const truncated = client(page([entry()]), [], 200, true)
        await expect(truncated.list({ query: 'cats' })).rejects.toMatchObject({
            code: 'invalid_response',
        })
    })

    test('a transport error never echoes the address, which holds the key', async () => {
        const fetcher: NetworkControlledBinaryFetcher = async () => {
            throw new Error(
                `connect ECONNREFUSED https://api.giphy.com/v1/gifs/trending?api_key=${apiKey}`
            )
        }
        const failing = createGiphyClient(apiKey, { fetcher })
        const error = await failing.list({ query: 'cats' }).catch(cause => cause)
        expect(error).toBeInstanceOf(GiphyError)
        expect(String(error.message)).not.toContain(apiKey)
    })
})
