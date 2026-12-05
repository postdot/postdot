import { expect, test } from 'bun:test'

import {
    BLUESKY_ENGAGEMENT_SCOPES,
    blueskyEngagement,
    hasBlueskyEngagementScope,
} from './engagement'

test('reads the authenticated post and uses strong references and owned record keys', async () => {
    const did = 'did:plc:owner'
    const uri = `at://${did}/app.bsky.feed.post/post`
    const session = blueskyEngagement(did, uri, 'like')!
    expect(hasBlueskyEngagementScope(BLUESKY_ENGAGEMENT_SCOPES, 'like')).toBe(true)
    expect(hasBlueskyEngagementScope(['atproto'], 'like')).toBe(false)
    expect(
        await session.read(async (url, init) => {
            expect(url).toStartWith('/xrpc/app.bsky.feed.getPosts?uris=')
            expect(new Headers(init?.headers).get('atproto-proxy')).toBe(
                'did:web:api.bsky.app#bsky_appview'
            )
            return Response.json({ posts: [{ uri, cid: 'fixture-cid', viewer: {} }] })
        })
    ).toBe(false)
    expect(session.request(true)).toMatchObject({
        url: '/xrpc/com.atproto.repo.createRecord',
        method: 'POST',
        body: {
            repo: did,
            collection: 'app.bsky.feed.like',
            record: { subject: { uri, cid: 'fixture-cid' } },
        },
    })
    expect(
        await session.read(async () =>
            Response.json({
                posts: [
                    {
                        uri,
                        cid: 'fixture-cid',
                        viewer: { like: `at://${did}/app.bsky.feed.like/reaction` },
                    },
                ],
            })
        )
    ).toBe(true)
    expect(session.request(false)).toMatchObject({
        url: '/xrpc/com.atproto.repo.deleteRecord',
        body: { rkey: 'reaction' },
    })
})

test('can undo a just-created reaction when the app view has not indexed its receipt', async () => {
    const did = 'did:plc:owner'
    const uri = `at://${did}/app.bsky.feed.post/post`
    const reference = `at://${did}/app.bsky.feed.like/receipt`
    const session = blueskyEngagement(did, uri, 'like', reference)!
    expect(
        await session.read(async () =>
            Response.json({ posts: [{ uri, cid: 'fixture-cid', viewer: {} }] })
        )
    ).toBe(false)
    expect(session.request(false)).toMatchObject({
        url: '/xrpc/com.atproto.repo.deleteRecord',
        body: { rkey: 'receipt' },
    })
})
