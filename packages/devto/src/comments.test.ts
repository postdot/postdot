import { describe, expect, test } from 'bun:test'

import { createDevtoCommentsReader, isDevtoArticleId } from './index'

describe('DEV Community comments reader', () => {
    test('reads nested comment trees and strips untrusted HTML safely', async () => {
        const requests: URL[] = []
        const reader = createDevtoCommentsReader({
            fetcher: async input => {
                const url = new URL(String(input))
                requests.push(url)
                return Response.json([
                    {
                        type_of: 'comment',
                        id_code: '2abc',
                        created_at: '2026-12-01T12:00:00Z',
                        body_html:
                            '<p>Great &amp; clear post!</p><script>alert(1)</script><p>Line 2</p>',
                        user: {
                            name: 'Ada Lovelace',
                            username: 'ada',
                            user_id: 42,
                        },
                        children: [
                            {
                                type_of: 'comment',
                                id_code: '2def',
                                created_at: '2026-12-01T12:05:00Z',
                                body_html: '<p>Thanks &lt;3</p>',
                                user: {
                                    name: 'Author',
                                    username: 'author_dev',
                                    user_id: 7,
                                },
                                children: [],
                            },
                        ],
                    },
                ])
            },
        })

        const read = await reader.readArticleComments({ articleId: '12345' })
        expect(requests).toHaveLength(1)
        expect(requests[0]!.pathname).toBe('/api/comments')
        expect(requests[0]!.searchParams.get('a_id')).toBe('12345')
        expect(read).toEqual({
            kind: 'available',
            rootUri: '12345',
            truncated: false,
            comments: [
                {
                    id: '2abc',
                    parentUri: null,
                    depth: 0,
                    authorId: '42',
                    authorHandle: 'ada',
                    text: 'Great & clear post!\nLine 2',
                    createdAt: Date.parse('2026-12-01T12:00:00Z'),
                    externalUrl: 'https://dev.to/ada/comment/2abc',
                },
                {
                    id: '2def',
                    parentUri: '2abc',
                    depth: 1,
                    authorId: '7',
                    authorHandle: 'author_dev',
                    text: 'Thanks <3',
                    createdAt: Date.parse('2026-12-01T12:05:00Z'),
                    externalUrl: 'https://dev.to/author_dev/comment/2def',
                },
            ],
        })
    })

    test('maps HTTP and network failures cleanly', async () => {
        const cases = [
            { status: 404, expected: 'not_found' },
            { status: 429, expected: 'rate_limited' },
            { status: 401, expected: 'not_authorized' },
            { status: 503, expected: 'temporarily_unavailable' },
        ] as const

        for (const entry of cases) {
            const reader = createDevtoCommentsReader({
                fetcher: async () => new Response('', { status: entry.status }),
            })
            expect(await reader.readArticleComments({ articleId: '12345' })).toEqual({
                kind: 'unavailable',
                rootUri: '12345',
                availability: entry.expected,
            })
        }

        const invalid = createDevtoCommentsReader({
            fetcher: async () => Response.json({ not: 'an array' }),
        })
        expect(await invalid.readArticleComments({ articleId: '12345' })).toEqual({
            kind: 'unavailable',
            rootUri: '12345',
            availability: 'invalid_response',
        })

        expect(isDevtoArticleId('12345')).toBe(true)
        expect(isDevtoArticleId('0')).toBe(false)
        expect(isDevtoArticleId('abc')).toBe(false)
    })
})
