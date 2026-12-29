import { expect, test } from 'bun:test'

import { blueskyEditRequest, readBlueskyEditablePost } from './edit'
import { hasBlueskyEditScope } from './edit-rules'

const did = 'did:plc:postdot-test'
const uri = `at://${did}/app.bsky.feed.post/3jzfcwijors2a`
const publishedAt = Date.parse('2026-12-27T10:00:00Z')
const link = {
    index: { byteStart: 5, byteEnd: 24 },
    features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.com' }],
}
const embed = { $type: 'app.bsky.embed.images', images: [{ alt: 'A kite', image: {} }] }

function bluesky(
    options: {
        accountRecord?: object
        record?: object
        seen?: object | null
        editShown?: boolean
        delayMs?: number
    } = {}
) {
    let looks = 0
    let delay = 0
    const record = { text: 'Teh https://example.com', facets: [link], embed, ...options.record }
    return {
        read: (minutes = 1) =>
            readBlueskyEditablePost({
                did,
                uri,
                now: () => publishedAt + minutes * 60_000 + delay,
                wait: async () => {},
                account: async path => {
                    delay = options.delayMs ?? 0
                    expect(path).toStartWith('/xrpc/com.atproto.repo.getRecord?')
                    return Response.json({
                        uri,
                        cid: 'cid-1',
                        value: record,
                        ...options.accountRecord,
                    })
                },
                network: async url => {
                    // The public network never receives the account's session.
                    expect(new URL(url).host).toBe('public.api.bsky.app')
                    const seen =
                        options.seen === null
                            ? []
                            : [
                                  {
                                      uri,
                                      cid: 'cid-1',
                                      indexedAt: new Date(publishedAt).toISOString(),
                                      ...(looks++ > 0 && options.editShown
                                          ? {
                                                editedAt: new Date(
                                                    publishedAt + 60_000
                                                ).toISOString(),
                                                cid: 'cid-2',
                                            }
                                          : {}),
                                      ...options.seen,
                                  },
                              ]
                    return Response.json({ posts: seen })
                },
            }),
    }
}

async function edit(text: string, options?: Parameters<typeof bluesky>[0]) {
    const post = await bluesky(options).read()
    if ('state' in post) throw new Error(post.message)
    return blueskyEditRequest(post, text)
}

test('changes the text and the place of its links, and leaves the rest as published', async () => {
    const request = await edit('The kite: https://example.com', { editShown: true })
    if ('state' in request) throw new Error(request.message)
    expect(request.body).toEqual({
        repo: did,
        collection: 'app.bsky.feed.post',
        rkey: '3jzfcwijors2a',
        swapRecord: 'cid-1',
        record: {
            text: 'The kite: https://example.com',
            facets: [expect.objectContaining({ index: { byteStart: 10, byteEnd: 29 } })],
            embed,
        },
    })
    expect(await request.confirm(Response.json({ uri, cid: 'cid-2' }))).toBe(true)
})

test('never prepares a replacement from the wrong account record or a missing post body', async () => {
    for (const accountRecord of [{ uri: uri + 'other' }, { value: [] }, { value: {} }]) {
        expect(await bluesky({ accountRecord }).read()).toMatchObject({
            code: 'remote_post_not_found',
        })
    }
})

test('keeps the live gallery and refuses to overwrite a newer media revision', async () => {
    const gallery = { $type: 'app.bsky.embed.gallery', items: [{ alt: 'New kite' }] }
    const request = await edit('The https://example.com', { record: { embed: gallery } })
    if ('state' in request) throw new Error(request.message)
    expect(request.body).toMatchObject({ swapRecord: 'cid-1', record: { embed: gallery } })
    expect(
        await request.rejection?.(Response.json({ error: 'InvalidSwap' }, { status: 400 }))
    ).toMatchObject({
        code: 'post_changed',
    })
})

test('does not call an edit done when readers still see the old text', async () => {
    const request = await edit('The https://example.com')
    if ('state' in request) throw new Error(request.message)
    expect(await request.confirm(Response.json({ uri, cid: 'cid-2' }))).toBe(false)
})

test('does not confirm a different edit at the same address', async () => {
    const request = await edit('The https://example.com', { editShown: true })
    if ('state' in request) throw new Error(request.message)
    expect(await request.confirm(Response.json({ uri, cid: 'another-edit' }))).toBe(false)
    expect(await request.confirm(Response.json({ uri }))).toBe(false)
})

test('stops when the edit window closes during the account read', async () => {
    expect(await bluesky({ delayMs: 1000 }).read(4.99)).toMatchObject({
        code: 'edit_window_closed',
    })
})

test('refuses before writing what the network would silently ignore', async () => {
    expect(await edit('The https://other.example')).toMatchObject({ code: 'invalid_content' })
    expect(await edit('The link is gone')).toMatchObject({ code: 'invalid_content' })
    expect(await edit(' ')).toMatchObject({ code: 'invalid_content' })
    expect(await edit(`https://example.com ${'a'.repeat(300)}`)).toMatchObject({
        code: 'invalid_content',
    })
    expect(await bluesky().read(5)).toMatchObject({ code: 'edit_window_closed' })
    expect(await bluesky({ seen: { editedAt: 'earlier' } }).read()).toMatchObject({
        code: 'edit_window_closed',
    })
    expect(await bluesky({ seen: { cid: 'cid-0' } }).read()).toMatchObject({ code: 'post_changed' })
    expect(await bluesky({ seen: null }).read()).toMatchObject({ code: 'remote_post_not_found' })
})

test('leaves the links of an old post plain, as they were published', async () => {
    const request = await edit('The https://example.com', { record: { facets: undefined } })
    if ('state' in request) throw new Error(request.message)
    expect((request.body as { record: object }).record).not.toHaveProperty('facets')
    for (const text of ['The https://other.example', 'The https://example.com #new', 'The']) {
        expect(await edit(text, { record: { facets: undefined } })).toMatchObject({
            code: 'invalid_content',
        })
    }
})

test('needs the permission to change posts, not only to write or delete them', () => {
    expect(hasBlueskyEditScope(['repo:app.bsky.feed.post?action=update'])).toBe(true)
    expect(
        hasBlueskyEditScope([
            'repo:app.bsky.feed.post?action=create',
            'repo:app.bsky.feed.post?action=delete',
            'repo:app.bsky.actor.profile?action=update',
        ])
    ).toBe(false)
})
