import { expect, test } from 'bun:test'

import { unpublishDevtoArticle } from './removal'

const input = {
    articleId: '123',
    accessToken: 'synthetic-token',
    signal: new AbortController().signal,
}

test('unpublishes the DEV article by making it a draft', async () => {
    expect(
        await unpublishDevtoArticle({
            ...input,
            async fetcher(url, init) {
                expect(String(url)).toBe('https://dev.to/api/articles/123')
                expect(init?.method).toBe('PUT')
                expect(init?.redirect).toBe('error')
                expect(new Headers(init?.headers).get('api-key')).toBe('synthetic-token')
                expect(JSON.parse(String(init?.body))).toEqual({ article: { published: false } })
                return Response.json({ id: 123, published: false })
            },
        })
    ).toEqual({ type: 'removed' })
})

test('recognizes a missing DEV article', async () => {
    expect(
        await unpublishDevtoArticle({
            ...input,
            fetcher: async () => new Response(null, { status: 404 }),
        })
    ).toEqual({ type: 'removed', alreadyGone: true })
})

test('requires a valid DEV API key', async () => {
    expect(
        await unpublishDevtoArticle({
            ...input,
            fetcher: async () => new Response(null, { status: 401 }),
        })
    ).toMatchObject({ type: 'permanent_failure', code: 'authentication_required' })
})

test('keeps a timeout or inconsistent DEV response uncertain', async () => {
    expect(
        await unpublishDevtoArticle({
            ...input,
            fetcher: async () => {
                throw new DOMException('Timed out', 'TimeoutError')
            },
        })
    ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
    expect(
        await unpublishDevtoArticle({
            ...input,
            fetcher: async () => Response.json({ id: 123, published: true }),
        })
    ).toMatchObject({ type: 'ambiguous', code: 'unexpected_response' })
})

test('refuses unsupported article identities without making a request', async () => {
    expect(
        await unpublishDevtoArticle({
            ...input,
            articleId: 'https://dev.to/author/article',
            fetcher: async () => {
                throw new Error('Unexpected request')
            },
        })
    ).toMatchObject({ type: 'permanent_failure', code: 'invalid_request' })
})
