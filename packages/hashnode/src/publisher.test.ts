import { describe, expect, it } from 'bun:test'

import type { HashnodeFetcher } from './contract'
import { createHashnodePublisher } from './publisher'

const TOKEN = 'hn-test-token-value'
interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: HashnodeFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function authorizationOf(call: RecordedCall): string {
    return new Headers(call.init?.headers).get('authorization') ?? ''
}

function jsonBody(call: RecordedCall): Record<string, unknown> {
    return JSON.parse(String(call.init?.body)) as Record<string, unknown>
}

describe('Hashnode publisher', () => {
    it('requires a fetcher instead of falling back to global fetch', () => {
        expect(() =>
            createHashnodePublisher({} as Parameters<typeof createHashnodePublisher>[0])
        ).toThrow(TypeError)
    })

    it('verifies a publication and the token account with the raw token header', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                data: {
                    publication: {
                        id: 'pub-123',
                        title: 'Field Notes',
                        url: 'https://blog.example.com/',
                    },
                    me: { id: 'user-1', username: 'writer', name: 'A Writer' },
                },
            }),
        ])
        const publisher = createHashnodePublisher({ fetcher })

        const result = await publisher.verifyPublication({
            publicationHost: 'https://blog.example.com/',
            accessToken: TOKEN,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                publicationId: 'pub-123',
                publicationHost: 'blog.example.com',
                title: 'Field Notes',
                url: 'https://blog.example.com/',
                username: 'writer',
                name: 'A Writer',
            },
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe('https://gql.hashnode.com')
        expect(authorizationOf(calls[0]!)).toBe(TOKEN)
        expect(authorizationOf(calls[0]!)).not.toStartWith('Bearer ')
        const body = jsonBody(calls[0]!)
        expect(String(body.query)).toContain('publication(host: $host)')
        expect(String(body.query)).toContain('me')
        expect(body.variables).toEqual({ host: 'blog.example.com' })
    })

    it('uses a configured endpoint URL when provided', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                data: {
                    publication: { id: 'pub-1', title: 'T', url: 'https://x.example.com/' },
                    me: { id: 'u', username: 'w', name: 'W' },
                },
            }),
        ])
        const publisher = createHashnodePublisher({
            fetcher,
            endpointUrl: 'https://gql-staging.example.test/graphql/',
        })
        await publisher.verifyPublication({ publicationHost: 'x.example.com', accessToken: TOKEN })
        expect(calls[0]!.url).toBe('https://gql-staging.example.test/graphql')
    })

    it('publishes Markdown with subtitle, slug tags, canonical URL, and cover image', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({
                data: {
                    publishPost: { post: { id: 'post-99', url: 'https://blog.example.com/hello' } },
                },
            }),
        ])
        const publisher = createHashnodePublisher({ fetcher })

        const outcome = await publisher.publishPost({
            accessToken: TOKEN,
            publicationId: 'pub-123',
            title: 'Hello Hashnode',
            contentMarkdown: '# Hello\n\nFirst **post**.',
            subtitle: 'A short hello.',
            tags: ['Product News', 'Release Notes'],
            originalArticleUrl: 'https://origin.example.com/hello',
            coverImageUrl: 'https://cdn.example.test/cover.png',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: 'post-99',
            externalUrl: 'https://blog.example.com/hello',
        })
        expect(authorizationOf(calls[0]!)).toBe(TOKEN)
        const body = jsonBody(calls[0]!)
        expect(String(body.query)).toContain('publishPost(input: $input)')
        expect(body.variables).toEqual({
            input: {
                title: 'Hello Hashnode',
                subtitle: 'A short hello.',
                contentMarkdown: '# Hello\n\nFirst **post**.',
                publicationId: 'pub-123',
                tags: [
                    { name: 'Product News', slug: 'product-news' },
                    { name: 'Release Notes', slug: 'release-notes' },
                ],
                originalArticleURL: 'https://origin.example.com/hello',
                coverImage: 'https://cdn.example.test/cover.png',
            },
        })
    })

    it('publishes a minimal post without optional fields', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ data: { publishPost: { post: { id: 'post-1' } } } }),
        ])
        const outcome = await createHashnodePublisher({ fetcher }).publishPost({
            accessToken: TOKEN,
            publicationId: 'pub-123',
            title: 'Plain',
            contentMarkdown: 'Body only.',
        })
        expect(outcome).toEqual({ type: 'published', externalId: 'post-1' })
        expect(jsonBody(calls[0]!).variables).toEqual({
            input: {
                title: 'Plain',
                contentMarkdown: 'Body only.',
                publicationId: 'pub-123',
            },
        })
    })

    it('never sends a request for invalid input', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createHashnodePublisher({ fetcher })
        const base = {
            accessToken: TOKEN,
            publicationId: 'pub-123',
            title: 'Title',
            contentMarkdown: 'Body',
        }
        for (const input of [
            { ...base, accessToken: 'has space' },
            { ...base, publicationId: '  ' },
            { ...base, title: '   ' },
            { ...base, contentMarkdown: '' },
            { ...base, subtitle: '   ' },
            { ...base, tags: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'] },
            { ...base, tags: ['News', 'news'] },
            { ...base, tags: ['!!!'] },
            { ...base, originalArticleUrl: 'ftp://example.com/post' },
            { ...base, originalArticleUrl: 'https://user:pass@example.com/post' },
            { ...base, coverImageUrl: 'not a url' },
        ]) {
            expect(await publisher.publishPost(input)).toMatchObject({
                type: 'permanent_failure',
                code: 'invalid_input',
            })
        }
        expect(
            await publisher.verifyPublication({
                publicationHost: 'no-dot-host',
                accessToken: TOKEN,
            })
        ).toEqual({
            kind: 'failure',
            outcome: expect.objectContaining({ code: 'invalid_input' }),
        })
        expect(calls).toHaveLength(0)
    })

    it('classifies HTTP responses without leaking the token', async () => {
        const cases = [
            { status: 302, type: 'permanent_failure', code: 'invalid_request' },
            { status: 401, type: 'permanent_failure', code: 'authentication_required' },
            { status: 403, type: 'permanent_failure', code: 'forbidden' },
            { status: 400, type: 'permanent_failure', code: 'invalid_request' },
            { status: 404, type: 'permanent_failure', code: 'invalid_request' },
            { status: 429, type: 'retryable_failure', code: 'rate_limited' },
            { status: 503, type: 'ambiguous', code: 'provider_failure' },
        ] as const
        for (const entry of cases) {
            const { fetcher } = recordingFetcher([
                Response.json({ message: `nope ${TOKEN}` }, { status: entry.status }),
            ])
            const outcome = await createHashnodePublisher({ fetcher }).publishPost({
                accessToken: TOKEN,
                publicationId: 'pub-123',
                title: 'Title',
                contentMarkdown: 'Body',
            })
            expect(outcome).toMatchObject({ type: entry.type, code: entry.code })
            expect(JSON.stringify(outcome)).not.toContain(TOKEN)
        }
    })

    it('classifies GraphQL errors on HTTP 200 as permanent failures', async () => {
        const auth = recordingFetcher([
            Response.json({ errors: [{ message: 'Unauthenticated: invalid token' }] }),
        ])
        expect(
            await createHashnodePublisher({ fetcher: auth.fetcher }).publishPost({
                accessToken: TOKEN,
                publicationId: 'pub-123',
                title: 'Title',
                contentMarkdown: 'Body',
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'authentication_required' })

        const input = recordingFetcher([
            Response.json({ errors: [{ message: 'Publication not found for host' }] }),
        ])
        expect(
            await createHashnodePublisher({ fetcher: input.fetcher }).verifyPublication({
                publicationHost: 'blog.example.com',
                accessToken: TOKEN,
            })
        ).toEqual({
            kind: 'failure',
            outcome: expect.objectContaining({
                type: 'permanent_failure',
                code: 'invalid_request',
            }),
        })
    })

    it('treats missing post data and network failures as ambiguous when publishing', async () => {
        const missing = recordingFetcher([Response.json({ data: { publishPost: null } })])
        expect(
            await createHashnodePublisher({ fetcher: missing.fetcher }).publishPost({
                accessToken: TOKEN,
                publicationId: 'pub-123',
                title: 'Title',
                contentMarkdown: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'missing_post_id' })

        const noData = recordingFetcher([Response.json({})])
        expect(
            await createHashnodePublisher({ fetcher: noData.fetcher }).publishPost({
                accessToken: TOKEN,
                publicationId: 'pub-123',
                title: 'Title',
                contentMarkdown: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'missing_post_id' })

        const nonJson = recordingFetcher([new Response('not json', { status: 200 })])
        expect(
            await createHashnodePublisher({ fetcher: nonJson.fetcher }).publishPost({
                accessToken: TOKEN,
                publicationId: 'pub-123',
                title: 'Title',
                contentMarkdown: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'missing_post_id' })

        const failing = createHashnodePublisher({
            fetcher: async () => {
                throw new Error('socket closed')
            },
        })
        expect(
            await failing.publishPost({
                accessToken: TOKEN,
                publicationId: 'pub-123',
                title: 'Title',
                contentMarkdown: 'Body',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
        expect(
            await failing.verifyPublication({
                publicationHost: 'blog.example.com',
                accessToken: TOKEN,
            })
        ).toEqual({
            kind: 'failure',
            outcome: expect.objectContaining({ type: 'retryable_failure' }),
        })
    })

    it('maps invalid verification payloads to a retryable failure', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ data: { publication: null, me: null } }),
        ])
        expect(
            await createHashnodePublisher({ fetcher }).verifyPublication({
                publicationHost: 'blog.example.com',
                accessToken: TOKEN,
            })
        ).toEqual({
            kind: 'failure',
            outcome: expect.objectContaining({
                type: 'retryable_failure',
                code: 'provider_failure',
            }),
        })
    })
})
