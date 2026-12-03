import { expect, test } from 'bun:test'

import { xEngagement } from './engagement'

test('uses metered mutation endpoints only on explicit X actions', async () => {
    const likes = xEngagement('10', '20', 'fixture', 'like')
    expect(await likes.read()).toBeUndefined()
    const like = likes.request(true)
    expect(like).toMatchObject({
        url: 'https://api.x.com/2/users/10/likes',
        method: 'POST',
        body: { tweet_id: '20' },
    })
    expect(await like.observe(Response.json({ data: { liked: true } }))).toBe(true)
    expect(likes.request(false)).toMatchObject({
        url: 'https://api.x.com/2/users/10/likes/20',
        method: 'DELETE',
    })
    expect(xEngagement('10', '20', 'fixture', 'repost').request(false)).toMatchObject({
        url: 'https://api.x.com/2/users/10/retweets/20',
        method: 'DELETE',
    })
})
