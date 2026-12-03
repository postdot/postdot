import { expect, test } from 'bun:test'

import { xRepost } from './engagement'

test('uses metered repost endpoints only on explicit X actions', async () => {
    const reposts = xRepost('10', '20', 'fixture')
    expect(await reposts.read()).toBeUndefined()
    const repost = reposts.request(true)
    expect(repost).toMatchObject({
        url: 'https://api.x.com/2/users/10/retweets',
        method: 'POST',
        body: { tweet_id: '20' },
    })
    expect(await repost.observe(Response.json({ data: { retweeted: true } }))).toBe(true)
    expect(reposts.request(false)).toMatchObject({
        url: 'https://api.x.com/2/users/10/retweets/20',
        method: 'DELETE',
    })
})
