import { expect, test } from 'bun:test'

import { hasMastodonPinScope, mastodonPin } from './pin'

test('uses the account scope, confirms status state and classifies Mastodon pin limits', async () => {
    expect(hasMastodonPinScope(['write:statuses'])).toBe(false)
    expect(hasMastodonPinScope(['write:accounts'])).toBe(true)
    expect(hasMastodonPinScope(['write'])).toBe(true)
    const protocol = mastodonPin('https://social.example', '123', 'token')
    const pin = protocol.request(true)
    const unpin = protocol.request(false)
    expect(pin).toMatchObject({
        url: 'https://social.example/api/v1/statuses/123/pin',
        method: 'POST',
        headers: { authorization: 'Bearer token' },
    })
    expect(unpin).toMatchObject({
        url: 'https://social.example/api/v1/statuses/123/unpin',
        method: 'POST',
    })
    expect(await pin.observe(Response.json({ id: '123', pinned: true }))).toBe(true)
    expect(await unpin.observe(Response.json({ id: '123', pinned: false }))).toBe(false)
    expect(
        await pin.reject?.(
            Response.json(
                {
                    error: 'Validation failed: You have already pinned the maximum number of posts',
                },
                { status: 422 }
            )
        )
    ).toMatchObject({ state: 'failed', code: 'pin_limit' })
    expect(
        await pin.reject?.(
            Response.json(
                { error: 'Posts that are only visible to mentioned users cannot be pinned' },
                { status: 422 }
            )
        )
    ).toBeUndefined()
    expect(
        await protocol.read(async (url, init) => {
            expect(url).toBe('https://social.example/api/v1/statuses/123')
            expect(init?.redirect).toBe('manual')
            return Response.json({ id: '123', pinned: true })
        })
    ).toBe(true)
})
