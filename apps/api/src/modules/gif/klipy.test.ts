import { describe, expect, test } from 'bun:test'

import type { NetworkControlledBinaryFetcher } from '@postdot/custom-http'

import { createKlipyClient, KlipyError, klipyLimits } from './klipy'

const apiKey = 'installation-own-key'

function entry(overrides: Record<string, unknown> = {}) {
    return {
        type: 'gif',
        id: 'gif-1',
        title: '  Dancing   cat ',
        file: {
            hd: { gif: { url: 'https://cdn.klipy.example/hd.gif', width: 480, height: 270 } },
            sm: { gif: { url: 'https://cdn.klipy.example/sm.gif', width: 160, height: 90 } },
        },
        ...overrides,
    }
}

function client(fetchJson: unknown, requests: URL[] = [], status = 200) {
    const fetcher: NetworkControlledBinaryFetcher = async input => {
        requests.push(input instanceof URL ? input : new URL(String(input)))
        return {
            status,
            headers: {},
            body: new TextEncoder().encode(JSON.stringify(fetchJson)),
            bodyTruncated: false,
        }
    }
    return createKlipyClient(apiKey, { fetcher })
}

describe('Klipy GIF search', () => {
    test('searches with the terms the person typed and the server keeps the key', async () => {
        const requests: URL[] = []
        const page = await client(
            { result: true, data: { data: [entry()], has_next: true } },
            requests
        ).list({ query: 'dancing cat', page: 2 })

        const request = requests[0]!
        expect(request.pathname).toContain('/gifs/search')
        expect(request.searchParams.get('q')).toBe('dancing cat')
        expect(request.searchParams.get('page')).toBe('2')
        // The key travels in the upstream address, never in what the caller receives.
        expect(request.pathname).toContain(apiKey)
        expect(JSON.stringify(page)).not.toContain(apiKey)

        expect(page.hasNext).toBe(true)
        expect(page.gifs).toEqual([
            {
                provider: 'klipy',
                id: 'gif-1',
                url: 'https://cdn.klipy.example/hd.gif',
                title: 'Dancing cat',
                previewUrl: 'https://cdn.klipy.example/sm.gif',
                width: 480,
                height: 270,
            },
        ])
    })

    test('an empty query lists trending GIFs instead of an empty search', async () => {
        const requests: URL[] = []
        await client({ result: true, data: { data: [], has_next: false } }, requests).list({})
        expect(requests[0]!.pathname).toContain('/gifs/trending')
        expect(requests[0]!.searchParams.get('per_page')).toBe(String(klipyLimits.perPage))
    })

    test('drops entries Klipy marks as ads, and entries without a usable file', async () => {
        const page = await client({
            result: true,
            data: {
                data: [
                    entry({ type: 'ad', id: 'ad-1' }),
                    entry({ id: 'no-file', file: {} }),
                    entry({
                        id: 'javascript',
                        file: { hd: { gif: { url: 'javascript:alert(1)' } } },
                    }),
                    entry(),
                ],
                has_next: false,
            },
        }).list({ query: 'cats' })
        expect(page.gifs.map(gif => gif.id)).toEqual(['gif-1'])
    })

    test('a refused key reads as an authorization failure, not a silent empty list', async () => {
        const refused = client({ result: false }, [], 401)
        await expect(refused.list({ query: 'cats' })).rejects.toMatchObject({
            code: 'unauthorized',
        })
    })

    test('an exhausted limit is reported separately so a surface can ask for patience', async () => {
        const limited = client({ result: false }, [], 429)
        await expect(limited.list({ query: 'cats' })).rejects.toBeInstanceOf(KlipyError)
        await expect(limited.list({ query: 'cats' })).rejects.toMatchObject({
            code: 'rate_limited',
        })
    })

    test('an answer that is not the documented shape is a failure rather than a partial list', async () => {
        const odd = client({ result: true, data: {} })
        await expect(odd.list({ query: 'cats' })).rejects.toMatchObject({
            code: 'invalid_response',
        })
    })

    test('a transport error never echoes the address, which holds the key', async () => {
        const fetcher: NetworkControlledBinaryFetcher = async () => {
            throw new Error(`connect ECONNREFUSED https://api.klipy.com/${apiKey}`)
        }
        const failing = createKlipyClient(apiKey, { fetcher })
        const error = await failing.list({ query: 'cats' }).catch(cause => cause)
        expect(error).toBeInstanceOf(KlipyError)
        expect(String(error.message)).not.toContain(apiKey)
    })
})
