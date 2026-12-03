import { describe, expect, test } from 'bun:test'

import {
    createInstagramCommentsReader,
    createInstagramCommentWriter,
    hasInstagramCommentPermission,
    INSTAGRAM_COMMENT_TEXT_LIMIT,
    INSTAGRAM_GRAPH_ORIGIN,
    INSTAGRAM_GRAPH_VERSION,
    instagramCommentTextValid,
    instagramFacebookGraphOrigin,
    isInstagramCommentId,
    isInstagramMediaId,
} from './index'

const accessToken = 'synthetic-instagram-token'
const mediaId = '17895695668004550'
const commentId = '17895695668004999'

describe('Instagram comments reader', () => {
    test('reads comments and fetches /replies edge on both Direct and Unified origins without leaking tokens in URLs', async () => {
        const requests: { url: URL; auth: string | null }[] = []
        const reader = createInstagramCommentsReader({
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({ url, auth: headers.get('authorization') })
                if (url.pathname.endsWith(`/${mediaId}/comments`)) {
                    return Response.json({
                        data: [
                            {
                                id: commentId,
                                text: 'Great photo!',
                                timestamp: '2026-12-01T11:00:00+0000',
                                username: 'ada',
                                from: { id: '42', username: 'ada' },
                            },
                        ],
                    })
                }
                if (url.pathname.endsWith(`/${commentId}/replies`)) {
                    return Response.json({
                        data: [
                            {
                                id: '17895695668005001',
                                text: 'Thank you!',
                                timestamp: '2026-12-01T11:05:00+0000',
                                username: 'postdot_official',
                            },
                        ],
                    })
                }
                return new Response('', { status: 404 })
            },
        })

        const read = await reader.readMediaComments({
            accessToken,
            mediaId,
            graphOrigin: instagramFacebookGraphOrigin,
        })
        expect(requests).toHaveLength(2)
        expect(requests[0]!.url.origin).toBe(instagramFacebookGraphOrigin)
        expect(requests[0]!.url.pathname).toBe(`/${INSTAGRAM_GRAPH_VERSION}/${mediaId}/comments`)
        expect(requests[1]!.url.pathname).toBe(`/${INSTAGRAM_GRAPH_VERSION}/${commentId}/replies`)
        for (const request of requests) {
            expect(request.url.toString()).not.toContain(accessToken)
            expect(request.auth).toBe(`Bearer ${accessToken}`)
        }
        expect(read).toEqual({
            kind: 'available',
            rootUri: mediaId,
            truncated: false,
            comments: [
                {
                    id: commentId,
                    parentUri: null,
                    depth: 0,
                    authorId: '42',
                    authorHandle: 'ada',
                    text: 'Great photo!',
                    createdAt: Date.parse('2026-12-01T11:00:00+0000'),
                },
                {
                    id: '17895695668005001',
                    parentUri: commentId,
                    depth: 1,
                    authorId: null,
                    authorHandle: 'postdot_official',
                    canReply: false,
                    text: 'Thank you!',
                    createdAt: Date.parse('2026-12-01T11:05:00+0000'),
                },
            ],
        })
    })

    test('keeps hidden comments readable and disables replies to them', async () => {
        const reader = createInstagramCommentsReader({
            fetcher: async () =>
                Response.json({
                    data: [
                        {
                            id: commentId,
                            text: 'Hidden by the account',
                            hidden: true,
                            replies: { data: [] },
                        },
                    ],
                }),
        })
        expect(await reader.readMediaComments({ accessToken, mediaId })).toMatchObject({
            kind: 'available',
            comments: [{ id: commentId, text: 'Hidden by the account', canReply: false }],
        })
    })

    test('maps Meta auth, missing, and Business Use Case 80001-80014 throttle errors', async () => {
        const cases = [
            {
                response: Response.json({ error: { code: 190 } }, { status: 400 }),
                expected: 'not_authorized',
            },
            {
                response: Response.json({ error: { code: 10 } }, { status: 403 }),
                expected: 'not_authorized',
            },
            {
                response: Response.json(
                    { error: { code: 100, error_subcode: 33 } },
                    { status: 400 }
                ),
                expected: 'not_found',
            },
            {
                response: Response.json({ error: { code: 80_004 } }, { status: 400 }),
                expected: 'rate_limited',
            },
            {
                response: new Response('', { status: 500 }),
                expected: 'temporarily_unavailable',
            },
        ] as const

        for (const entry of cases) {
            const reader = createInstagramCommentsReader({ fetcher: async () => entry.response })
            expect(await reader.readMediaComments({ accessToken, mediaId })).toEqual({
                kind: 'unavailable',
                rootUri: mediaId,
                availability: entry.expected,
            })
        }
    })
})

describe('Instagram comment writer', () => {
    test('posts first comments to /{media-id}/comments and replies to /{comment-id}/replies', async () => {
        const requests: { url: URL; body: string; auth: string | null }[] = []
        const writer = createInstagramCommentWriter({
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({
                    url,
                    body: String(init?.body ?? ''),
                    auth: headers.get('authorization'),
                })
                return Response.json({ id: '17895695668006001' })
            },
        })

        const first = await writer.publishFirstComment({
            accessToken,
            mediaId,
            text: 'First comment',
            graphOrigin: INSTAGRAM_GRAPH_ORIGIN,
        })
        expect(first).toEqual({
            type: 'published',
            externalId: '17895695668006001',
        })
        expect(requests[0]!.url.origin).toBe(INSTAGRAM_GRAPH_ORIGIN)
        expect(requests[0]!.url.pathname).toBe(`/${INSTAGRAM_GRAPH_VERSION}/${mediaId}/comments`)
        expect(requests[0]!.url.toString()).not.toContain(accessToken)
        expect(requests[0]!.auth).toBe(`Bearer ${accessToken}`)

        const reply = await writer.publishReply({
            accessToken,
            commentId,
            text: 'Replying back',
            graphOrigin: instagramFacebookGraphOrigin,
        })
        expect(reply).toEqual({
            type: 'published',
            externalId: '17895695668006001',
        })
        expect(requests[1]!.url.origin).toBe(instagramFacebookGraphOrigin)
        expect(requests[1]!.url.pathname).toBe(`/${INSTAGRAM_GRAPH_VERSION}/${commentId}/replies`)
    })

    test('maps rate limits and post-send timeouts to transient_failure and ambiguous', async () => {
        const throttled = createInstagramCommentWriter({
            fetcher: async () =>
                Response.json(
                    { error: { code: 80_014, message: 'throttled' } },
                    { status: 400, headers: { 'retry-after': '60' } }
                ),
        })
        expect(await throttled.publishReply({ accessToken, commentId, text: 'Reply' })).toEqual({
            type: 'deferred',
            effectOccurred: false,
            errorMessage: 'Instagram rate limited the comment request',
            resumeAfterMs: 60_000,
        })

        const timedOut = createInstagramCommentWriter({
            fetcher: async () => {
                throw new DOMException('timeout', 'TimeoutError')
            },
        })
        expect(await timedOut.publishFirstComment({ accessToken, mediaId, text: 'First' })).toEqual(
            {
                type: 'ambiguous',
                errorMessage: 'The Instagram comment outcome could not be confirmed',
            }
        )
    })

    test('checks Direct and Unified comment permissions and IDs', () => {
        expect(
            hasInstagramCommentPermission([
                'instagram_business_basic',
                'instagram_business_content_publish',
            ])
        ).toBe(false)
        expect(
            hasInstagramCommentPermission([
                'instagram_business_basic',
                'instagram_business_content_publish',
                'instagram_business_manage_comments',
            ])
        ).toBe(true)
        expect(
            hasInstagramCommentPermission(['instagram_basic', 'instagram_content_publish'])
        ).toBe(false)
        expect(
            hasInstagramCommentPermission([
                'instagram_basic',
                'instagram_content_publish',
                'instagram_manage_comments',
            ])
        ).toBe(true)
        expect(isInstagramMediaId(mediaId)).toBe(true)
        expect(isInstagramCommentId('abc')).toBe(false)
        expect(instagramCommentTextValid('a'.repeat(INSTAGRAM_COMMENT_TEXT_LIMIT + 1))).toBe(false)
    })
})

describe('Instagram comment writer dispatch boundary', () => {
    test('a cancellation before sending fails without a request and a bare 429 is rate limited', async () => {
        let calls = 0
        const writer = createInstagramCommentWriter({
            fetcher: async () => {
                calls += 1
                return new Response('slow down', { status: 429 })
            },
        })
        const controller = new AbortController()
        controller.abort()
        expect(
            await writer.publishFirstComment({
                accessToken,
                mediaId,
                text: 'Never sent',
                signal: controller.signal,
            })
        ).toEqual({
            type: 'permanent_failure',
            effectOccurred: false,
            errorMessage: 'The Instagram comment was cancelled before dispatch',
        })
        expect(calls).toBe(0)

        expect(await writer.publishReply({ accessToken, commentId, text: 'Throttled' })).toEqual({
            type: 'retryable_failure',
            effectOccurred: false,
            errorMessage: 'Instagram rate limited the comment request',
        })
        expect(calls).toBe(1)
    })
})
