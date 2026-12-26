import { describe, expect, it } from 'bun:test'

import type { GhostFetcher } from './contract'
import { createGhostPublisher } from './publisher'

const API_KEY = `${'0'.repeat(24)}:${'a'.repeat(64)}`
interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: GhostFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function authorizationOf(call: RecordedCall): string {
    const headers = new Headers(call.init?.headers)
    return headers.get('authorization') ?? ''
}

describe('Ghost publisher', () => {
    it('verifies a site with a signed Admin API token', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                site: { title: 'Field Notes', url: 'https://blog.example.test/' },
            }),
        ])
        const publisher = createGhostPublisher({ fetcher, now: () => 1_700_000_000_000 })

        const result = await publisher.verifySite({
            siteUrl: 'https://blog.example.test/',
            adminApiKey: API_KEY,
        })

        expect(result).toEqual({
            kind: 'success',
            value: { title: 'Field Notes', url: 'https://blog.example.test/' },
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe('https://blog.example.test/ghost/api/admin/site/')
        const authorization = authorizationOf(calls[0]!)
        expect(authorization.startsWith('Ghost ')).toBe(true)
        expect(authorization.split('.')).toHaveLength(3)
        expect(new Headers(calls[0]!.init?.headers).get('user-agent')).toBe('Postdot/0.1')
    })

    it('publishes HTML source with status, tags, feature image and excerpt', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json(
                {
                    posts: [
                        {
                            id: '0123456789abcdef01234567',
                            url: 'https://blog.example.test/hello-ghost/',
                            status: 'draft',
                        },
                    ],
                },
                { status: 201 }
            ),
        ])
        const publisher = createGhostPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: 'https://blog.example.test',
            adminApiKey: API_KEY,
            title: 'Hello Ghost',
            bodyText:
                '# Hello\n\nFirst **post** with a [link](https://example.test).\n\n- One\n- Two',
            status: 'draft',
            tags: ['release', 'notes'],
            featureImageUrl: 'https://cdn.example.test/cover.png',
            customExcerpt: 'A short hello.',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: '0123456789abcdef01234567',
            externalUrl: 'https://blog.example.test/hello-ghost/',
        })
        expect(calls[0]!.url).toBe('https://blog.example.test/ghost/api/admin/posts/?source=html')
        expect(calls[0]!.init?.method).toBe('POST')
        expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
            posts: [
                {
                    title: 'Hello Ghost',
                    html: '<h1>Hello</h1>\n<p>First <strong>post</strong> with a <a href="https://example.test">link</a>.</p>\n<ul>\n<li>One</li>\n<li>Two</li>\n</ul>',
                    status: 'draft',
                    feature_image: 'https://cdn.example.test/cover.png',
                    tags: [{ name: 'release' }, { name: 'notes' }],
                    custom_excerpt: 'A short hello.',
                },
            ],
        })
    })

    it('defaults to published and escapes raw HTML in the body', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ posts: [{ id: 'abc123' }] }, { status: 201 }),
        ])
        const publisher = createGhostPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: 'https://blog.example.test',
            adminApiKey: API_KEY,
            title: 'Plain',
            bodyText: 'Text with <script>alert(1)</script> inside.',
        })

        expect(outcome).toEqual({ type: 'published', externalId: 'abc123' })
        const body = JSON.parse(String(calls[0]!.init?.body)) as {
            posts: Array<{ status: string; html: string }>
        }
        expect(body.posts[0]!.status).toBe('published')
        expect(body.posts[0]!.html).toBe(
            '<p>Text with &lt;script&gt;alert(1)&lt;/script&gt; inside.</p>'
        )
    })

    it('never sends a request for invalid input', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createGhostPublisher({ fetcher })

        expect(
            await publisher.publishPost({
                siteUrl: 'http://blog.example.test',
                adminApiKey: API_KEY,
                title: 'Title',
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishPost({
                siteUrl: 'https://blog.example.test',
                adminApiKey: 'not-a-key',
                title: 'Title',
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishPost({
                siteUrl: 'https://blog.example.test',
                adminApiKey: API_KEY,
                title: '  ',
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.publishPost({
                siteUrl: 'https://blog.example.test',
                adminApiKey: API_KEY,
                title: 'Title',
                bodyText: 'Body',
                tags: ['News', 'news'],
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(
            await publisher.verifySite({
                siteUrl: 'https://blog.example.test',
                adminApiKey: 'not-a-key',
            })
        ).toEqual({
            kind: 'failure',
            outcome: expect.objectContaining({ code: 'invalid_input' }),
        })
        expect(calls).toHaveLength(0)
    })

    it('classifies provider responses without leaking the key or token', async () => {
        const cases = [
            { status: 302, type: 'permanent_failure', code: 'invalid_request' },
            { status: 401, type: 'permanent_failure', code: 'authentication_required' },
            { status: 403, type: 'permanent_failure', code: 'forbidden' },
            { status: 429, type: 'retryable_failure', code: 'rate_limited' },
            { status: 422, type: 'permanent_failure', code: 'invalid_request' },
            { status: 503, type: 'ambiguous', code: 'provider_failure' },
        ] as const

        for (const entry of cases) {
            const { fetcher } = recordingFetcher([
                Response.json(
                    { errors: [{ message: `nope ${API_KEY}` }] },
                    { status: entry.status }
                ),
            ])
            const publisher = createGhostPublisher({ fetcher })
            const outcome = await publisher.publishPost({
                siteUrl: 'https://blog.example.test',
                adminApiKey: API_KEY,
                title: 'Title',
                bodyText: 'Body',
            })
            expect(outcome).toMatchObject({ type: entry.type, code: entry.code })
            expect(JSON.stringify(outcome)).not.toContain(API_KEY)
            expect(JSON.stringify(outcome)).not.toContain('eyJ')
        }
    })

    it('treats a missing post identifier and network failures as ambiguous', async () => {
        const missing = recordingFetcher([Response.json({ posts: [] }, { status: 201 })])
        const missingOutcome = await createGhostPublisher({
            fetcher: missing.fetcher,
        }).publishPost({
            siteUrl: 'https://blog.example.test',
            adminApiKey: API_KEY,
            title: 'Title',
            bodyText: 'Body',
        })
        expect(missingOutcome).toMatchObject({ type: 'ambiguous', code: 'missing_post_id' })

        const failing = createGhostPublisher({
            fetcher: async () => {
                throw new Error('socket closed')
            },
        })
        expect(
            await failing.publishPost({
                siteUrl: 'https://blog.example.test',
                adminApiKey: API_KEY,
                title: 'Title',
                bodyText: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
        expect(
            await failing.verifySite({
                siteUrl: 'https://blog.example.test',
                adminApiKey: API_KEY,
            })
        ).toEqual({
            kind: 'failure',
            outcome: expect.objectContaining({ type: 'retryable_failure' }),
        })
    })

    it('maps invalid site payloads in verification to a retryable failure', async () => {
        const { fetcher } = recordingFetcher([Response.json({ site: { title: 'Missing URL' } })])
        const result = await createGhostPublisher({ fetcher }).verifySite({
            siteUrl: 'https://blog.example.test',
            adminApiKey: API_KEY,
        })
        expect(result).toEqual({
            kind: 'failure',
            outcome: expect.objectContaining({
                type: 'retryable_failure',
                code: 'provider_failure',
            }),
        })
    })

    it('preserves a subdirectory path on Ghost site URLs', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                site: { title: 'Subdir Blog', url: 'https://example.test/blog/' },
            }),
        ])
        const result = await createGhostPublisher({ fetcher }).verifySite({
            siteUrl: 'https://example.test/blog/',
            adminApiKey: API_KEY,
        })
        expect(result).toEqual({
            kind: 'success',
            value: { title: 'Subdir Blog', url: 'https://example.test/blog/' },
        })
        expect(calls[0]!.url).toBe('https://example.test/blog/ghost/api/admin/site/')
    })
})
