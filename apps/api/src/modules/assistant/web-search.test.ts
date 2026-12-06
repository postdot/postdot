import { describe, expect, test } from 'bun:test'
import { isIP } from 'node:net'

import type {
    CustomHttpRequest,
    CustomHttpResponse,
    ResolvedNetworkAddress,
} from '@postdot/custom-http'
import { createInstallationWebSearchSettingsStore, createSecretCipher } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import {
    createWebSearcher,
    createWebSearchSettingsService,
    testWebSearch,
    WebSearchError,
    type WebSearchConfig,
    type WebSearchSettingsInput,
} from './web-search'

const fakeKey = 'tf-test-key-not-real'

function memoryStore() {
    let value: string | null = null
    return {
        read: async () => value,
        write: async (payload: string) => {
            value = payload
        },
        remove: async () => {
            value = null
        },
    }
}

interface Seen {
    readonly url: URL
    readonly address: string
    readonly headers: Readonly<Record<string, string>>
}

function network(
    answer: (request: CustomHttpRequest) => Partial<CustomHttpResponse>,
    dns: Record<string, readonly string[]> = {}
) {
    const seen: Seen[] = []
    return {
        seen,
        options: {
            resolveHostname: async (hostname: string): Promise<ResolvedNetworkAddress[]> =>
                (isIP(hostname) !== 0 ? [hostname] : (dns[hostname] ?? ['203.0.114.10'])).map(
                    address => ({ address, family: address.includes(':') ? 6 : 4 })
                ),
            requester: {
                async request(input: CustomHttpRequest): Promise<CustomHttpResponse> {
                    seen.push({
                        url: input.url,
                        address: input.address.address,
                        headers: input.headers,
                    })
                    const response = answer(input)
                    return {
                        status: response.status ?? 200,
                        headers: response.headers ?? { 'content-type': 'application/json' },
                        body: response.body ?? '',
                        bodyTruncated: false,
                    }
                },
            },
        },
    }
}

const tinyFishBody = JSON.stringify({
    query: 'postdot release',
    results: [
        {
            position: 1,
            site_name: 'Example News',
            title: 'Postdot 2 ships',
            snippet: 'The release adds web search.',
            url: 'https://news.example/postdot-2',
            date: '2026-12-04',
        },
        {
            position: 2,
            site_name: 'Docs',
            title: 'Guide',
            snippet: 'How to install.',
            url: 'javascript:alert(1)',
        },
    ],
    total_results: 2,
    page: 0,
})

const tinyFish: WebSearchConfig = { provider: 'tinyfish', apiKey: fakeKey }

async function failure(promise: Promise<unknown>): Promise<WebSearchError> {
    try {
        await promise
    } catch (error) {
        if (error instanceof WebSearchError) return error
        throw error
    }
    throw new Error('Expected the search to fail')
}

describe('web search settings', () => {
    const tinyFishInput: WebSearchSettingsInput = {
        provider: 'tinyfish',
        searxngUrl: '',
        apiKey: fakeKey,
    }

    test('has no service by default and takes the deployment seed until saved', async () => {
        const none = await createWebSearchSettingsService({ store: memoryStore() })
        expect(none.current()).toBeUndefined()
        expect(none.view()).toEqual({
            provider: 'tinyfish',
            searxngUrl: '',
            searchesPerDay: 100,
            pageReadsPerDay: 300,
            hasApiKey: false,
            ready: false,
            source: 'none',
        })
        const seeded = await createWebSearchSettingsService({
            store: memoryStore(),
            initial: { provider: 'tinyfish', apiKey: fakeKey },
        })
        expect(seeded.current()).toEqual(tinyFish)
        expect(seeded.view()).toMatchObject({ source: 'deployment', hasApiKey: true, ready: true })
        await seeded.save({ ...tinyFishInput, apiKey: undefined, searchesPerDay: 20 })
        expect(seeded.current()).toEqual(tinyFish)
        expect(seeded.view()).toMatchObject({ source: 'database', searchesPerDay: 20 })
        expect(seeded.budgets()).toEqual({ searchesPerDay: 20, pageReadsPerDay: 300 })
    })

    test('needs a TinyFish key or a valid SearXNG address before the tools can search', async () => {
        const service = await createWebSearchSettingsService({ store: memoryStore() })
        await service.save({ ...tinyFishInput, apiKey: undefined })
        expect(service.current()).toBeUndefined()
        expect(service.view().ready).toBe(false)
        expect(() => service.candidate({ ...tinyFishInput, apiKey: undefined })).toThrow(
            expect.objectContaining({ reason: 'missing_api_key' })
        )
        expect(() => service.candidate({ provider: 'searxng', searxngUrl: '' })).toThrow(
            expect.objectContaining({ reason: 'invalid_searxng_url' })
        )
        for (const searxngUrl of [
            'searxng:8080',
            'ftp://searxng',
            'http://admin:secret@searxng:8080',
            'http://searxng:8080/?q=x',
            'http://169.254.169.254',
            'http://[fd00:ec2::254]',
        ])
            await expect(service.save({ provider: 'searxng', searxngUrl })).rejects.toMatchObject({
                reason: 'invalid_searxng_url',
            })
        expect(service.current()).toBeUndefined()
        await service.save({
            provider: 'searxng',
            searxngUrl: 'http://searxng:8080/',
        })
        expect(service.current()).toEqual({
            provider: 'searxng',
            searxngUrl: 'http://searxng:8080',
        })
    })

    test('keeps the key across service switches until it is removed', async () => {
        let changes = 0
        const service = await createWebSearchSettingsService({
            store: memoryStore(),
            onChange: () => changes++,
        })
        await service.save(tinyFishInput)
        await service.save({
            provider: 'searxng',
            searxngUrl: 'http://searxng:8080',
        })
        expect(service.view().hasApiKey).toBe(true)
        await service.save({ ...tinyFishInput, apiKey: undefined })
        expect(service.current()).toEqual(tinyFish)
        await service.save({ ...tinyFishInput, apiKey: null })
        expect(service.view()).toMatchObject({ hasApiKey: false, ready: false })
        expect(service.current()).toBeUndefined()
        expect(changes).toBe(4)
    })

    test('stores the key encrypted in the database', async () => {
        const { database } = await openTestDatabase()
        try {
            const store = createInstallationWebSearchSettingsStore(
                database,
                createSecretCipher({
                    domain: 'postdot.installation-web-search',
                    keyId: 'test-v1',
                    key: new Uint8Array(32).fill(9),
                })
            )
            const service = await createWebSearchSettingsService({ store })
            await service.save(tinyFishInput)
            const rows = await database.sql
                .statement<{ ciphertext: Uint8Array }>(
                    'select ciphertext from installation_web_search_settings'
                )
                .all()
            expect(rows).toHaveLength(1)
            expect(Buffer.from(rows[0]!.ciphertext).toString('latin1')).not.toContain(fakeKey)
            const reopened = await createWebSearchSettingsService({ store })
            expect(reopened.current()).toEqual(tinyFish)
            expect(JSON.stringify(reopened.view())).not.toContain(fakeKey)
        } finally {
            await closeTestDatabase(database)
        }
    })
})

describe('TinyFish adapter', () => {
    test('sends only the query terms and filters, and returns short results', async () => {
        const fake = network(() => ({ body: tinyFishBody }))
        const searcher = createWebSearcher({ network: fake.options })
        const results = await searcher.search(tinyFish, {
            query: '  postdot   release ',
            recency: 'week',
            news: true,
            language: 'FR',
        })
        expect(results).toEqual([
            {
                title: 'Postdot 2 ships',
                url: 'https://news.example/postdot-2',
                snippet: 'The release adds web search.',
                date: '2026-12-04',
                source: 'Example News',
            },
        ])
        expect(fake.seen).toHaveLength(1)
        const sent = fake.seen[0]!
        expect(sent.url.origin).toBe('https://api.search.tinyfish.ai')
        expect([...sent.url.searchParams]).toEqual([
            ['query', 'postdot release'],
            ['language', 'fr'],
            ['domain_type', 'news'],
            ['recency_minutes', '10080'],
        ])
        expect(sent.headers['x-api-key']).toBe(fakeKey)
        expect(sent.headers.cookie).toBeUndefined()
    })

    test('refuses long queries and odd languages without calling the service', async () => {
        const fake = network(() => ({ body: tinyFishBody }))
        const searcher = createWebSearcher({ network: fake.options })
        const draft = 'Our launch post: '.repeat(30)
        expect((await failure(searcher.search(tinyFish, { query: draft }))).code).toBe(
            'invalid_query'
        )
        expect(
            (await failure(searcher.search(tinyFish, { query: 'news', language: 'en&page=9' })))
                .code
        ).toBe('invalid_query')
        expect(fake.seen).toEqual([])
    })

    test('explains a refused key, an empty allowance and missing credits', async () => {
        const answers = [
            { status: 401, body: '{"error":{"code":"INVALID_API_KEY","message":"bad"}}' },
            { status: 402, body: '{"error":{"code":"FREE_ALLOWANCE_EXHAUSTED","message":"x"}}' },
            { status: 402, body: '{"error":{"code":"INSUFFICIENT_CREDITS","message":"x"}}' },
        ]
        const errors: WebSearchError[] = []
        for (const answer of answers) {
            const searcher = createWebSearcher({ network: network(() => answer).options })
            errors.push(await failure(searcher.search(tinyFish, { query: 'postdot' })))
        }
        expect(errors.map(error => error.code)).toEqual([
            'unauthorized',
            'payment_required',
            'payment_required',
        ])
        expect(errors[1]!.message).toContain('daily')
        expect(errors[2]!.message).toContain('credits')
        for (const error of errors) expect(error.message).not.toContain(fakeKey)
    })

    test('waits out Retry-After before calling the service again', async () => {
        let time = Date.UTC(2026, 11, 6)
        let limited = true
        const fake = network(() =>
            limited
                ? { status: 429, headers: { 'retry-after': '30' }, body: '{}' }
                : { body: tinyFishBody }
        )
        const searcher = createWebSearcher({ network: fake.options, now: () => time })
        const first = await failure(searcher.search(tinyFish, { query: 'postdot' }))
        expect(first).toMatchObject({ code: 'rate_limited', retryAfterSeconds: 30 })
        limited = false
        time += 10_000
        expect(await failure(searcher.search(tinyFish, { query: 'postdot' }))).toMatchObject({
            code: 'rate_limited',
            retryAfterSeconds: 20,
        })
        expect(fake.seen).toHaveLength(1)
        time += 20_000
        expect(await searcher.search(tinyFish, { query: 'postdot' })).toHaveLength(1)
        expect(fake.seen).toHaveLength(2)
    })

    test('the settings check reports the outcome without throwing', async () => {
        const ok = createWebSearcher({ network: network(() => ({ body: tinyFishBody })).options })
        expect(await testWebSearch(ok, tinyFish)).toMatchObject({ ok: true, results: 1 })
        const refused = createWebSearcher({
            network: network(() => ({ status: 401, body: '{}' })).options,
        })
        expect(await testWebSearch(refused, tinyFish)).toMatchObject({
            ok: false,
            code: 'unauthorized',
        })
    })
})

describe('SearXNG adapter', () => {
    const searxngBody = JSON.stringify({
        results: [
            {
                url: 'https://blog.example/post',
                title: 'A post',
                content: 'Snippet text',
                engine: 'duckduckgo',
                publishedDate: '2026-11-30T00:00:00',
            },
        ],
    })

    test('reaches the configured private address and nothing else', async () => {
        const fake = network(() => ({ body: searxngBody }), { searxng: ['10.0.0.5'] })
        const searcher = createWebSearcher({ network: fake.options })
        const config: WebSearchConfig = { provider: 'searxng', searxngUrl: 'http://searxng:8080' }
        expect(await searcher.search(config, { query: 'postdot', recency: 'month' })).toEqual([
            {
                title: 'A post',
                url: 'https://blog.example/post',
                snippet: 'Snippet text',
                date: '2026-11-30T00:00:00',
                source: 'duckduckgo',
            },
        ])
        const sent = fake.seen[0]!
        expect(sent.address).toBe('10.0.0.5')
        expect(sent.url.pathname).toBe('/search')
        expect(Object.fromEntries(sent.url.searchParams)).toEqual({
            q: 'postdot',
            format: 'json',
            time_range: 'month',
        })
    })

    test('opens no other private address: no redirects, no private TinyFish', async () => {
        const redirecting = network(
            () => ({ status: 302, headers: { location: 'http://10.0.0.6/admin' }, body: '' }),
            { searxng: ['10.0.0.5'] }
        )
        const searxng = createWebSearcher({ network: redirecting.options })
        expect(
            (
                await failure(
                    searxng.search(
                        { provider: 'searxng', searxngUrl: 'http://searxng:8080' },
                        { query: 'x' }
                    )
                )
            ).code
        ).toBe('unavailable')
        expect(redirecting.seen.map(request => request.address)).toEqual(['10.0.0.5'])

        const rebound = network(() => ({ body: tinyFishBody }), {
            'api.search.tinyfish.ai': ['10.0.0.5'],
        })
        const tiny = createWebSearcher({ network: rebound.options })
        expect((await failure(tiny.search(tinyFish, { query: 'x' }))).code).toBe('unavailable')
        expect(rebound.seen).toEqual([])
    })

    test('says when the JSON format is off', async () => {
        const searcher = createWebSearcher({
            network: network(() => ({ status: 403, body: 'Forbidden' }), {
                searxng: ['10.0.0.5'],
            }).options,
        })
        const error = await failure(
            searcher.search(
                { provider: 'searxng', searxngUrl: 'http://searxng:8080' },
                { query: 'postdot' }
            )
        )
        expect(error.code).toBe('unauthorized')
        expect(error.message).toContain('json')
    })
})
