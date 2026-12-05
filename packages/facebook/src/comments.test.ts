import { describe, expect, test } from 'bun:test'

import {
    createFacebookCommentsReader,
    createFacebookCommentWriter,
    FACEBOOK_COMMENT_TEXT_LIMIT,
    FACEBOOK_GRAPH_VERSION,
    facebookCommentTextValid,
    facebookPostPageId,
    isFacebookCommentId,
} from './index'

const pageToken = 'synthetic-facebook-page-token'
const pageId = '1234567890'
const postId = `${pageId}_9876543210`

describe('Facebook Page comments reader', () => {
    test('reads chronological comments and nested replies without putting tokens in URLs', async () => {
        const requests: { url: URL; init?: RequestInit }[] = []
        const reader = createFacebookCommentsReader({
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                requests.push({ url, init })
                return Response.json({
                    data: [
                        {
                            id: '9876543210_1001',
                            message: 'First top-level comment',
                            created_time: '2026-12-01T10:00:00+0000',
                            from: { id: '555', name: 'Ada Lovelace' },
                            permalink_url: 'https://www.facebook.com/page/posts/1001',
                            comments: {
                                data: [
                                    {
                                        id: '9876543210_1002',
                                        message: 'Nested reply',
                                        created_time: '2026-12-01T10:05:00+0000',
                                        from: { id: pageId, name: 'Postdot Page' },
                                        permalink_url: 'https://evil.example/phish',
                                    },
                                ],
                            },
                        },
                        {
                            id: '9876543210_1003',
                            message: 'Comment without author metadata',
                            created_time: '2026-12-01T10:10:00+0000',
                        },
                    ],
                    paging: { next: 'https://graph.facebook.com/next' },
                })
            },
        })

        const read = await reader.readPostComments({ pageToken, postId })
        expect(requests).toHaveLength(1)
        expect(requests[0]!.url.pathname).toBe(`/${FACEBOOK_GRAPH_VERSION}/${postId}/comments`)
        expect(requests[0]!.url.toString()).not.toContain(pageToken)
        expect(requests[0]!.init?.headers).toMatchObject({
            authorization: `Bearer ${pageToken}`,
        })

        expect(read).toEqual({
            kind: 'available',
            rootUri: postId,
            truncated: true,
            comments: [
                {
                    id: '9876543210_1001',
                    parentUri: null,
                    depth: 0,
                    authorId: '555',
                    authorName: 'Ada Lovelace',
                    text: 'First top-level comment',
                    createdAt: Date.parse('2026-12-01T10:00:00+0000'),
                    externalUrl: 'https://www.facebook.com/page/posts/1001',
                },
                {
                    id: '9876543210_1002',
                    parentUri: '9876543210_1001',
                    depth: 1,
                    authorId: pageId,
                    authorName: 'Postdot Page',
                    text: 'Nested reply',
                    createdAt: Date.parse('2026-12-01T10:05:00+0000'),
                    externalUrl: null,
                },
                {
                    id: '9876543210_1003',
                    parentUri: null,
                    depth: 0,
                    authorId: null,
                    authorName: null,
                    text: 'Comment without author metadata',
                    createdAt: Date.parse('2026-12-01T10:10:00+0000'),
                    externalUrl: null,
                },
            ],
        })
    })

    test('paginates using the cursor on the original Graph endpoint', async () => {
        const calls: URL[] = []
        const reader = createFacebookCommentsReader({
            fetcher: async input => {
                const url = new URL(String(input))
                calls.push(url)
                return url.searchParams.has('after')
                    ? Response.json({ data: [{ id: '1002', message: 'Second page' }] })
                    : Response.json({
                          data: [{ id: '1001', message: 'First page' }],
                          paging: {
                              next: 'https://other.example/next',
                              cursors: { after: 'opaque' },
                          },
                      })
            },
        })

        expect(await reader.readPostComments({ pageToken, postId })).toMatchObject({
            kind: 'available',
            truncated: false,
            comments: [{ id: '1001' }, { id: '1002' }],
        })
        expect(calls.map(url => [url.origin, url.searchParams.get('after')])).toEqual([
            ['https://graph.facebook.com', null],
            ['https://graph.facebook.com', 'opaque'],
        ])
    })

    test('maps Meta auth, missing, rate-limit (including Business Use Case 80001-80014), and network errors', async () => {
        const cases = [
            {
                response: Response.json(
                    { error: { code: 190, message: 'expired' } },
                    { status: 400 }
                ),
                expected: 'not_authorized',
            },
            {
                response: Response.json(
                    { error: { code: 200, message: 'denied' } },
                    { status: 403 }
                ),
                expected: 'not_authorized',
            },
            {
                response: Response.json(
                    { error: { code: 100, error_subcode: 33, message: 'missing' } },
                    { status: 400 }
                ),
                expected: 'not_found',
            },
            {
                response: Response.json({ error: { code: 32, message: 'limit' } }, { status: 400 }),
                expected: 'rate_limited',
            },
            {
                response: Response.json(
                    { error: { code: 80_001, message: 'page buc limit' } },
                    { status: 400 }
                ),
                expected: 'rate_limited',
            },
            {
                response: Response.json(
                    { error: { code: 80_014, message: 'buc limit' } },
                    { status: 400 }
                ),
                expected: 'rate_limited',
            },
            {
                response: new Response('', { status: 503 }),
                expected: 'temporarily_unavailable',
            },
        ] as const

        for (const entry of cases) {
            const reader = createFacebookCommentsReader({
                fetcher: async () => entry.response,
            })
            const read = await reader.readPostComments({ pageToken, postId })
            expect(read).toEqual({
                kind: 'unavailable',
                rootUri: postId,
                availability: entry.expected,
            })
        }

        const throwing = createFacebookCommentsReader({
            fetcher: async () => {
                throw new Error('network down')
            },
        })
        expect(await throwing.readPostComments({ pageToken, postId })).toEqual({
            kind: 'unavailable',
            rootUri: postId,
            availability: 'temporarily_unavailable',
        })
    })
})

describe('Facebook Page comment writer', () => {
    test('posts first comments and replies with Bearer header and maps errors and timeouts', async () => {
        const requests: { url: URL; body: string; auth: string | null }[] = []
        const writer = createFacebookCommentWriter({
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({
                    url,
                    body: String(init?.body ?? ''),
                    auth: headers.get('authorization'),
                })
                return Response.json({ id: '9876543210_2001' })
            },
        })

        const outcome = await writer.publishComment({
            pageToken,
            parentId: postId,
            text: 'First comment on Facebook',
        })
        expect(outcome).toEqual({
            type: 'published',
            externalId: '9876543210_2001',
        })
        expect(requests[0]!.url.pathname).toBe(`/${FACEBOOK_GRAPH_VERSION}/${postId}/comments`)
        expect(requests[0]!.url.toString()).not.toContain(pageToken)
        expect(requests[0]!.auth).toBe(`Bearer ${pageToken}`)
        expect(requests[0]!.body).toBe('message=First+comment+on+Facebook')

        const throttled = createFacebookCommentWriter({
            fetcher: async () =>
                Response.json(
                    { error: { code: 80_002, message: 'throttled' } },
                    { status: 400, headers: { 'retry-after': '120' } }
                ),
        })
        expect(
            await throttled.publishComment({
                pageToken,
                parentId: '9876543210_1001',
                text: 'Reply text',
            })
        ).toEqual({
            type: 'deferred',
            effectOccurred: false,
            errorMessage: 'Facebook rate limited the comment request',
            resumeAfterMs: 120_000,
        })

        const timedOut = createFacebookCommentWriter({
            fetcher: async () => {
                throw new DOMException('aborted', 'TimeoutError')
            },
        })
        expect(
            await timedOut.publishComment({
                pageToken,
                parentId: postId,
                text: 'Timed out comment',
            })
        ).toEqual({
            type: 'ambiguous',
            errorMessage: 'The Facebook comment outcome could not be confirmed',
        })
    })

    test('validates Facebook IDs and comment text limits', () => {
        expect(facebookPostPageId(postId)).toBe(pageId)
        expect(facebookPostPageId('not-a-post')).toBeNull()
        expect(isFacebookCommentId('9876543210_1001')).toBe(true)
        expect(isFacebookCommentId('1001')).toBe(true)
        expect(isFacebookCommentId('abc')).toBe(false)
        expect(facebookCommentTextValid('Hello')).toBe(true)
        expect(facebookCommentTextValid('   ')).toBe(false)
        expect(facebookCommentTextValid('a'.repeat(FACEBOOK_COMMENT_TEXT_LIMIT + 1))).toBe(false)
    })
})

describe('Facebook Page comment writer dispatch boundary', () => {
    test('a cancellation before sending fails without a request and a bare 429 is rate limited', async () => {
        let calls = 0
        const writer = createFacebookCommentWriter({
            fetcher: async () => {
                calls += 1
                return new Response('slow down', { status: 429 })
            },
        })
        const controller = new AbortController()
        controller.abort()
        expect(
            await writer.publishComment({
                pageToken,
                parentId: postId,
                text: 'Never sent',
                signal: controller.signal,
            })
        ).toEqual({
            type: 'permanent_failure',
            effectOccurred: false,
            errorMessage: 'The Facebook comment was cancelled before dispatch',
        })
        expect(calls).toBe(0)

        expect(
            await writer.publishComment({ pageToken, parentId: postId, text: 'Throttled' })
        ).toEqual({
            type: 'retryable_failure',
            effectOccurred: false,
            errorMessage: 'Facebook rate limited the comment request',
        })
        expect(calls).toBe(1)
    })
})
