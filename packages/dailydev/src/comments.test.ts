import { describe, expect, it } from 'bun:test'

import { createDailydevCommentsReader } from './comments'

const TOKEN = 'dailydev-comments-token-secret'

describe('daily.dev comments reader', () => {
    it('reads one bounded page of comments including nested replies', async () => {
        let called: { url: string; auth: string | null } | undefined
        let calls = 0
        const reader = createDailydevCommentsReader({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: async (input, init) => {
                calls += 1
                called = {
                    url: String(input),
                    auth: new Headers(init?.headers).get('authorization'),
                }
                return Response.json({
                    data: [
                        {
                            id: 'c-1',
                            content: 'Great post!',
                            createdAt: '2026-12-01T10:00:00.000Z',
                            permalink: 'https://app.daily.dev/posts/p-1#c-1',
                            author: { id: 'u-1', name: 'Grace', username: 'grace' },
                            children: [
                                {
                                    id: 'c-2',
                                    content: 'Thanks!',
                                    createdAt: '2026-12-01T10:05:00.000Z',
                                    permalink: 'https://app.daily.dev/posts/p-1#c-2',
                                    author: { id: 'u-2', name: 'Ada', username: null },
                                    children: [],
                                },
                            ],
                        },
                    ],
                    pagination: { hasNextPage: true, cursor: 'more' },
                })
            },
        })

        const read = await reader.readPostComments({ apiKey: TOKEN, postId: 'post-1' })
        expect(calls).toBe(1)
        expect(called).toEqual({
            url: 'https://dailydev.test/public/v1/posts/post-1/comments?limit=100&sort=newest',
            auth: `Bearer ${TOKEN}`,
        })
        expect(read).toEqual({
            kind: 'available',
            rootUri: 'post-1',
            truncated: true,
            comments: [
                {
                    id: 'c-1',
                    parentUri: null,
                    depth: 0,
                    authorId: 'u-1',
                    authorHandle: 'grace',
                    text: 'Great post!',
                    createdAt: Date.parse('2026-12-01T10:00:00.000Z'),
                    externalUrl: 'https://app.daily.dev/posts/p-1#c-1',
                },
                {
                    id: 'c-2',
                    parentUri: 'c-1',
                    depth: 1,
                    authorId: 'u-2',
                    authorHandle: 'Ada',
                    text: 'Thanks!',
                    createdAt: Date.parse('2026-12-01T10:05:00.000Z'),
                    externalUrl: 'https://app.daily.dev/posts/p-1#c-2',
                },
            ],
        })
    })

    it('maps 429 and 401 to availability states', async () => {
        const reader = createDailydevCommentsReader({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: async () => Response.json({ error: 'rate_limit' }, { status: 429 }),
        })
        await expect(reader.readPostComments({ apiKey: TOKEN, postId: 'post-1' })).resolves.toEqual(
            {
                kind: 'unavailable',
                rootUri: 'post-1',
                availability: 'rate_limited',
            }
        )

        const unauth = createDailydevCommentsReader({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: async () => Response.json({ error: 'unauthorized' }, { status: 401 }),
        })
        await expect(unauth.readPostComments({ apiKey: TOKEN, postId: 'post-1' })).resolves.toEqual(
            {
                kind: 'unavailable',
                rootUri: 'post-1',
                availability: 'not_authorized',
            }
        )
    })
})
