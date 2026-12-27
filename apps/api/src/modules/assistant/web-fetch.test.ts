import { describe, expect, test } from 'bun:test'
import { isIP } from 'node:net'
import { gzipSync } from 'node:zlib'

import type {
    CustomHttpRequest,
    CustomHttpResponse,
    ResolvedNetworkAddress,
} from '@postdot/custom-http'

import { createWebPageFetcher, WebFetchError, webFetchLimits } from './web-fetch'

const publicAddress = '93.184.216.34'

type Answer = Partial<CustomHttpResponse> & { readonly bytes?: Uint8Array }

/** A fake network: DNS answers from a table, and the socket layer records where it connected. */
function network(
    answers: Record<string, Answer | ((request: CustomHttpRequest) => Answer | Promise<Answer>)>,
    dns: Record<string, readonly string[] | (() => readonly string[])> = {}
) {
    const connections: { url: string; address: string }[] = []
    return {
        connections,
        resolveHostname: async (hostname: string): Promise<ResolvedNetworkAddress[]> => {
            // An address literal resolves to itself, as with the system resolver.
            const entry = isIP(hostname) !== 0 ? [hostname] : (dns[hostname] ?? [publicAddress])
            const addresses = typeof entry === 'function' ? entry() : entry
            return addresses.map(address => ({
                address,
                family: address.includes(':') ? 6 : 4,
            }))
        },
        requester: {
            async request(input: CustomHttpRequest): Promise<CustomHttpResponse> {
                connections.push({ url: input.url.href, address: input.address.address })
                const entry = answers[input.url.href]
                if (entry === undefined)
                    return { status: 404, headers: {}, body: '', bodyTruncated: false }
                const answer = typeof entry === 'function' ? await entry(input) : entry
                const bytes = answer.bytes ?? new TextEncoder().encode(answer.body ?? '')
                // Like the real requester: keep at most the allowed bytes.
                const kept = bytes.subarray(0, input.maxResponseBytes)
                return {
                    status: answer.status ?? 200,
                    headers: answer.headers ?? { 'content-type': 'text/html; charset=utf-8' },
                    body: new TextDecoder().decode(kept),
                    bodyBytes: kept,
                    bodyTruncated: bytes.byteLength > input.maxResponseBytes,
                }
            },
        },
    }
}

function fetcher(fake: ReturnType<typeof network>, ownOrigins: readonly string[] = []) {
    return createWebPageFetcher({
        ownOrigins,
        network: { resolveHostname: fake.resolveHostname, requester: fake.requester },
        now: () => Date.UTC(2026, 11, 6, 12),
    })
}

async function failure(promise: Promise<unknown>): Promise<WebFetchError> {
    try {
        await promise
    } catch (error) {
        if (error instanceof WebFetchError) return error
        throw error
    }
    throw new Error('Expected the fetch to fail')
}

const article = `<html><head><title>Launch notes</title></head><body>
<nav><a href="/">Home</a></nav><article><h1>Version 2</h1>
<p>Released on <strong>4 December</strong>. Read <a href="/docs">the docs</a>.</p></article>
<footer>Contact</footer></body></html>`

describe('web_fetch reads public pages', () => {
    test('returns readable Markdown with the final address and retrieval time', async () => {
        const fake = network({ 'https://news.example/launch': { body: article } })
        const page = await fetcher(fake).fetch('https://news.example/launch')
        expect(page).toEqual({
            url: 'https://news.example/launch',
            title: 'Launch notes',
            markdown:
                '# Version 2\n\nReleased on **4 December** . Read [the docs](https://news.example/docs).',
            truncated: false,
            retrievedAt: Date.UTC(2026, 11, 6, 12),
        })
        expect(fake.connections).toEqual([
            { url: 'https://news.example/launch', address: publicAddress },
        ])
    })

    test('upgrades plain HTTP and reads text pages as they are', async () => {
        const fake = network({
            'https://news.example/notes.txt': {
                body: 'Plain notes',
                headers: { 'content-type': 'text/plain' },
            },
        })
        const page = await fetcher(fake).fetch('http://news.example/notes.txt')
        expect(page.url).toBe('https://news.example/notes.txt')
        expect(page.markdown).toBe('Plain notes')
    })
})

describe('web_fetch only reaches public addresses', () => {
    const literals = [
        'https://127.0.0.1/',
        'https://10.0.0.8/',
        'https://172.16.4.2/',
        'https://192.168.1.10/',
        'https://100.64.0.1/',
        'https://169.254.169.254/latest/meta-data/',
        'https://0.0.0.0/',
        'https://[::1]/',
        'https://[fd00::1]/',
        'https://[fe80::1]/',
        'https://[::ffff:127.0.0.1]/',
        'https://[::ffff:a9fe:a9fe]/',
    ]
    for (const address of literals)
        test(`refuses ${address}`, async () => {
            const fake = network({})
            expect((await failure(fetcher(fake).fetch(address))).code).toBe('blocked')
            expect(fake.connections).toEqual([])
        })

    test('refuses names that resolve to private, mixed or metadata addresses', async () => {
        const fake = network(
            {},
            {
                'intranet.example': ['10.1.2.3'],
                'mixed.example': [publicAddress, '192.168.0.4'],
                'v6.example': ['fc00::5'],
                'metadata.example': ['169.254.169.254'],
            }
        )
        for (const host of ['intranet', 'mixed', 'v6', 'metadata'])
            expect((await failure(fetcher(fake).fetch(`https://${host}.example/`))).code).toBe(
                'blocked'
            )
        expect(fake.connections).toEqual([])
    })

    test('connects to the checked address and checks again on each hop (DNS rebinding)', async () => {
        let lookups = 0
        const fake = network(
            {
                'https://rebind.example/start': {
                    status: 302,
                    headers: { location: '/next' },
                },
            },
            { 'rebind.example': () => (lookups++ === 0 ? [publicAddress] : ['127.0.0.1']) }
        )
        expect((await failure(fetcher(fake).fetch('https://rebind.example/start'))).code).toBe(
            'blocked'
        )
        expect(fake.connections).toEqual([
            { url: 'https://rebind.example/start', address: publicAddress },
        ])
    })

    test('refuses redirects to private addresses and to other schemes', async () => {
        const fake = network({
            'https://news.example/a': {
                status: 301,
                headers: { location: 'https://192.168.1.1/admin' },
            },
            'https://news.example/b': { status: 302, headers: { location: 'file:///etc/passwd' } },
            'https://news.example/c': {
                status: 307,
                headers: { location: 'https://user:secret@news.example/' },
            },
        })
        const pages = fetcher(fake)
        expect((await failure(pages.fetch('https://news.example/a'))).code).toBe('blocked')
        expect((await failure(pages.fetch('https://news.example/b'))).code).toBe('invalid_url')
        expect((await failure(pages.fetch('https://news.example/c'))).code).toBe('invalid_url')
        expect(fake.connections.map(connection => connection.address)).toEqual([
            publicAddress,
            publicAddress,
            publicAddress,
        ])
    })

    test('never reads this installation, by any of its addresses', async () => {
        const fake = network({})
        const pages = fetcher(fake, ['https://postdot.example.org', 'https://studio.example.org'])
        for (const address of [
            'https://postdot.example.org/api/projects',
            'http://STUDIO.example.org/dashboard',
        ])
            expect((await failure(pages.fetch(address))).code).toBe('blocked')
        const redirect = network({
            'https://news.example/out': {
                status: 302,
                headers: { location: 'https://postdot.example.org/api/settings/assistant' },
            },
        })
        expect(
            (
                await failure(
                    fetcher(redirect, ['https://postdot.example.org']).fetch(
                        'https://news.example/out'
                    )
                )
            ).code
        ).toBe('blocked')
        expect(fake.connections).toEqual([])
        expect(redirect.connections).toHaveLength(1)
    })

    test('refuses the installation own origin with a trailing DNS dot', async () => {
        const fake = network({
            'https://postdot.example.org./api/instance/status': { body: article },
        })
        expect(
            (
                await failure(
                    fetcher(fake, ['https://postdot.example.org']).fetch(
                        'https://postdot.example.org./api/instance/status'
                    )
                )
            ).code
        ).toBe('blocked')
        expect(fake.connections).toEqual([])
    })

    test('rejects other schemes, credentials and non-standard ports before any lookup', async () => {
        const fake = network({})
        for (const address of [
            'ftp://news.example/',
            'file:///etc/passwd',
            'javascript:alert(1)',
            'https://user:pass@news.example/',
            'https://news.example:8443/',
            'not a url',
        ])
            expect((await failure(fetcher(fake).fetch(address))).code).toBe('invalid_url')
        expect(fake.connections).toEqual([])
    })
})

describe('web_fetch stays within its limits', () => {
    test('stops after the redirect limit', async () => {
        const answers: Record<string, Answer> = {}
        for (let hop = 0; hop <= webFetchLimits.maxRedirects + 1; hop++)
            answers[`https://loop.example/${hop}`] = {
                status: 302,
                headers: { location: `/${hop + 1}` },
            }
        const fake = network(answers)
        expect((await failure(fetcher(fake).fetch('https://loop.example/0'))).code).toBe(
            'too_many_redirects'
        )
        expect(fake.connections).toHaveLength(webFetchLimits.maxRedirects + 1)
    })

    test('cuts a long page and flags it', async () => {
        const paragraph = `<p>${'word '.repeat(200)}</p>`
        const huge = `<html><body><article>${paragraph.repeat(3_000)}</article></body></html>`
        const fake = network({ 'https://big.example/': { body: huge } })
        const page = await fetcher(fake).fetch('https://big.example/')
        expect(page.truncated).toBe(true)
        expect(page.markdown.length).toBeLessThanOrEqual(webFetchLimits.maxMarkdownLength)
    })

    test('refuses compressed bodies that expand past the limit', async () => {
        const bomb = gzipSync(new Uint8Array(webFetchLimits.maxDecodedBytes + 1024))
        const fake = network({
            'https://bomb.example/': {
                bytes: bomb,
                headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' },
            },
        })
        expect((await failure(fetcher(fake).fetch('https://bomb.example/'))).code).toBe('too_large')
    })

    test('reports a site that does not answer in time', async () => {
        const fake = network({
            'https://slow.example/': () => {
                throw new DOMException('The operation timed out.', 'TimeoutError')
            },
        })
        const error = await failure(fetcher(fake).fetch('https://slow.example/'))
        expect(error.code).toBe('unavailable')
        expect(error.message).toContain('in time')
    })

    test('limits parallel reads', async () => {
        const release = Promise.withResolvers<void>()
        const fake = network({
            'https://wait.example/': async () => {
                await release.promise
                return { body: article }
            },
        })
        const pages = fetcher(fake)
        const pending = Array.from({ length: webFetchLimits.concurrency }, () =>
            pages.fetch('https://wait.example/')
        )
        expect((await failure(pages.fetch('https://wait.example/'))).code).toBe('unavailable')
        release.resolve()
        expect((await Promise.all(pending)).map(page => page.title)).toEqual(
            Array(webFetchLimits.concurrency).fill('Launch notes')
        )
        expect((await pages.fetch('https://wait.example/')).title).toBe('Launch notes')
    })

    test('names refusals, missing pages and files it cannot read', async () => {
        const fake = network({
            'https://site.example/private': { status: 403 },
            'https://site.example/gone': { status: 404 },
            'https://site.example/report.pdf': {
                body: '%PDF',
                headers: { 'content-type': 'application/pdf' },
            },
        })
        const pages = fetcher(fake)
        expect((await failure(pages.fetch('https://site.example/private'))).code).toBe('refused')
        expect((await failure(pages.fetch('https://site.example/gone'))).code).toBe('not_found')
        expect((await failure(pages.fetch('https://site.example/report.pdf'))).code).toBe(
            'unsupported'
        )
    })
})
