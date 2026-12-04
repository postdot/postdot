import { expect, test } from 'bun:test'

import { readXMetrics } from './analytics'
import { searchXReplies } from './comments'
import { createXPublisher } from './publisher'

test('collects X public and owner metrics with the connected user token', async () => {
    const result = await readXMetrics(
        { id: '123', post: true, privateMetrics: true, token: 'fixture' },
        async (input, init) => {
            expect(String(input)).toBe(
                'https://api.x.com/2/tweets/123?tweet.fields=public_metrics,non_public_metrics,organic_metrics'
            )
            expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture')
            return Response.json({
                data: {
                    id: '123',
                    public_metrics: { reply_count: 0 },
                    non_public_metrics: { url_link_clicks: 5 },
                    organic_metrics: { impression_count: 7 },
                },
            })
        }
    )
    expect(result.metrics).toMatchObject({
        reply_count: 0,
        url_link_clicks: 5,
        organic_impression_count: 7,
    })
})

test('searches recent replies by conversation and preserves parent identifiers', async () => {
    const result = await searchXReplies('123', 'fixture', async input => {
        const url = new URL(String(input))
        expect(url.pathname).toBe('/2/tweets/search/recent')
        expect(url.searchParams.get('query')).toBe('conversation_id:123 is:reply')
        return Response.json({
            data: [
                {
                    id: '125',
                    text: 'Nested',
                    author_id: '42',
                    referenced_tweets: [{ type: 'replied_to', id: '124' }],
                },
            ],
            includes: { users: [{ id: '42', username: 'operator' }] },
        })
    })
    expect(result.posts).toEqual([
        expect.objectContaining({ id: '125', parentId: '124', username: 'operator' }),
    ])
})

test('reports the X reply restriction as a confirmed refusal', async () => {
    const publisher = createXPublisher({
        fetcher: async () =>
            Response.json(
                {
                    type: 'https://api.x.com/2/problems/not-authorized-for-resource',
                },
                { status: 403 }
            ),
    })
    expect(
        await publisher.publishTweet({ accessToken: 'fixture', text: 'Reply', replyToId: '123' })
    ).toMatchObject({
        type: 'permanent_failure',
        effectOccurred: false,
        errorMessage: expect.stringContaining('mention the connected account'),
    })
})
