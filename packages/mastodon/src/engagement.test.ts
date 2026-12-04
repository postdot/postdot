import { expect, test } from 'bun:test'

import { mastodonEngagement } from './engagement'

test('uses favourite and reblog endpoints and reads boost wrappers', async () => {
    const origin = 'https://social.example'
    const like = mastodonEngagement(origin, '10', 'fixture', 'like')
    expect(like.request(false)).toMatchObject({
        url: `${origin}/api/v1/statuses/10/unfavourite`,
        method: 'POST',
    })
    const boost = mastodonEngagement(origin, '10', 'fixture', 'repost').request(true)
    expect(boost.url).toBe(`${origin}/api/v1/statuses/10/reblog`)
    expect(
        await boost.observe(Response.json({ id: '11', reblog: { id: '10', reblogged: true } }))
    ).toBe(true)
    expect(await like.read(async () => new Response(null, { status: 429 }))).toMatchObject({
        code: 'rate_limited',
    })
})

test('explains why a server rejected a boost of a restricted post', async () => {
    const session = mastodonEngagement('https://social.example', '10', 'fixture', 'repost')
    const request = session.request(true, async () =>
        Response.json({ id: '10', visibility: 'private' })
    )
    expect(await request.reject?.(new Response(null, { status: 403 }))).toMatchObject({
        state: 'failed',
        code: 'repost_visibility_restricted',
    })
})
