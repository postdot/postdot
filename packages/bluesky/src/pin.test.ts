import { expect, test } from 'bun:test'

import { BLUESKY_PIN_SCOPE, blueskyPin, hasBlueskyPinScope } from './pin'

const did = 'did:plc:owner'
const post = `at://${did}/app.bsky.feed.post/first`
const profile = `at://${did}/app.bsky.actor.profile/self`
const bio = {
    $type: 'app.bsky.actor.profile',
    displayName: 'Example',
    description: 'Bio',
    avatar: { ref: { $link: 'avatar-cid' } },
    labels: { values: [] },
    custom: 'future field',
}

test('replaces only the Bluesky profile pin with the current post strong reference', async () => {
    expect(hasBlueskyPinScope([BLUESKY_PIN_SCOPE])).toBe(true)
    expect(hasBlueskyPinScope(['repo:app.bsky.actor.profile?action=create&action=update'])).toBe(
        true
    )
    expect(hasBlueskyPinScope(['repo:app.bsky.actor.profile?action=create'])).toBe(false)
    expect(blueskyPin('did:plc:other', post)).toBeNull()

    const protocol = blueskyPin(did, post)!
    const recorded: string[] = []
    const request = await protocol.request(true, async path => {
        recorded.push(path)
        const query = new URL(path, 'https://pds.example').searchParams
        if (query.get('collection') === 'app.bsky.actor.profile')
            return Response.json({
                uri: profile,
                cid: 'profile-cid',
                value: {
                    ...bio,
                    pinnedPost: { uri: `at://${did}/app.bsky.feed.post/old`, cid: 'old-cid' },
                },
            })
        return Response.json({ uri: post, cid: 'post-cid' })
    })
    const repo = encodeURIComponent(did)
    expect(recorded).toEqual([
        `/xrpc/com.atproto.repo.getRecord?repo=${repo}&collection=app.bsky.actor.profile&rkey=self`,
        `/xrpc/com.atproto.repo.getRecord?repo=${repo}&collection=app.bsky.feed.post&rkey=first`,
    ])
    if (typeof request === 'boolean' || 'state' in request) throw new Error('Expected request')
    expect(request).toMatchObject({
        url: '/xrpc/com.atproto.repo.putRecord',
        method: 'POST',
        body: {
            repo: did,
            collection: 'app.bsky.actor.profile',
            rkey: 'self',
            swapRecord: 'profile-cid',
            record: { ...bio, pinnedPost: { uri: post, cid: 'post-cid' } },
        },
    })
    expect(await request.observe(Response.json({ uri: profile, cid: 'new-profile-cid' }))).toBe(
        true
    )
    expect(
        await request.reject?.(Response.json({ error: 'InvalidSwap' }, { status: 400 }))
    ).toMatchObject({
        state: 'failed',
        code: 'profile_changed',
    })
})

test('unpinning leaves another post pinned and removes only the requested pin', async () => {
    const protocol = blueskyPin(did, post)!
    const current = (uri: string) => async () =>
        Response.json({
            uri: profile,
            cid: 'profile-cid',
            value: { ...bio, pinnedPost: { uri, cid: 'post-cid' } },
        })
    expect(await protocol.request(false, current(`at://${did}/app.bsky.feed.post/other`))).toBe(
        false
    )
    const request = await protocol.request(false, current(post))
    if (typeof request === 'boolean' || 'state' in request) throw new Error('Expected request')
    expect(request.body).toEqual({
        repo: did,
        collection: 'app.bsky.actor.profile',
        rkey: 'self',
        swapRecord: 'profile-cid',
        record: bio,
    })
    expect(await protocol.read(current(post))).toBe(true)
})

test('treats a missing profile as unpinned and separates it from an unreadable profile', async () => {
    const protocol = blueskyPin(did, post)!
    const missing = async () =>
        Response.json(
            { error: 'RecordNotFound', message: 'Could not locate record' },
            { status: 400 }
        )
    const unavailable = async () => Response.json({ error: 'InternalServerError' }, { status: 500 })
    expect(await protocol.read(missing)).toBe(false)
    expect(await protocol.request(false, missing)).toBe(false)
    expect(await protocol.request(true, missing)).toMatchObject({ code: 'profile_unavailable' })
    expect(await protocol.read(unavailable)).toBeUndefined()
    expect(await protocol.request(false, unavailable)).toMatchObject({
        code: 'profile_unreadable',
    })
})
