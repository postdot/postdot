import { describe, expect, it } from 'bun:test'

import { QuoteTargetError } from '@postdot/core'

import { blueskyQuoteChannelProfile } from './channel-profile'
import { BLUESKY_QUOTE_EXECUTION_CONTRACT_REVISION } from './contract'
import { blueskyChannelProfileValidationAdapter } from './external'
import { createBlueskyPublisher, type BlueskyPublisherAgent } from './publisher'
import { parseBlueskyQuoteUrl, resolveBlueskyQuote } from './quote'

// cspell:disable-next-line
const cid = 'bafyreiecx6dujwoeqpdzl27w67z4h46hyklk3an4i4cvvmioaqb2qbyo5u'
const did = 'did:plc:author'
const uri = `at://${did}/app.bsky.feed.post/quoted3k`

function appView(routes: Record<string, () => Response>) {
    const calls: string[] = []
    const fetcher = async (input: URL) => {
        calls.push(`${input.pathname}?${input.searchParams}`)
        const route = routes[input.pathname]
        if (!route) throw new Error(`Unexpected request ${input.pathname}`)
        return route()
    }
    return { calls, fetcher }
}

const posts = (viewer: Record<string, unknown> = {}) =>
    Response.json({ posts: [{ uri, cid, viewer }] })

describe('Bluesky quote links', () => {
    it('reads the handle or DID and record key from a bsky.app link', () => {
        expect(parseBlueskyQuoteUrl('https://bsky.app/profile/Alice.bsky.social/post/3kq')).toEqual(
            { actor: 'alice.bsky.social', key: '3kq' }
        )
        expect(parseBlueskyQuoteUrl(`https://bsky.app/profile/${did}/post/3kq/`)).toEqual({
            actor: did,
            key: '3kq',
        })
        for (const value of [
            'https://bsky.app/profile/alice.bsky.social',
            'https://evil.example/profile/alice/post/3kq',
            'http://bsky.app/profile/alice/post/3kq',
        ])
            expect(() => parseBlueskyQuoteUrl(value)).toThrow(QuoteTargetError)
    })
})

describe('Bluesky quote resolution', () => {
    it('resolves a handle into the strong reference of the quoted post', async () => {
        const { calls, fetcher } = appView({
            '/xrpc/com.atproto.identity.resolveHandle': () => Response.json({ did }),
            '/xrpc/app.bsky.feed.getPosts': () => posts(),
            '/xrpc/com.atproto.repo.getRecord': () =>
                Response.json({ error: 'RecordNotFound' }, { status: 400 }),
        })
        expect(
            await resolveBlueskyQuote(
                'https://bsky.app/profile/alice.bsky.social/post/quoted3k',
                fetcher
            )
        ).toEqual({ uri, cid })
        expect(calls).toEqual([
            '/xrpc/com.atproto.identity.resolveHandle?handle=alice.bsky.social',
            `/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(uri)}`,
            `/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(did)}&collection=app.bsky.feed.postgate&rkey=quoted3k`,
        ])
    })

    it('refuses a post whose postgate disables quotes', async () => {
        const { fetcher } = appView({
            '/xrpc/app.bsky.feed.getPosts': () => posts(),
            '/xrpc/com.atproto.repo.getRecord': () =>
                Response.json({
                    value: { embeddingRules: [{ $type: 'app.bsky.feed.postgate#disableRule' }] },
                }),
        })
        await expect(
            resolveBlueskyQuote(`https://bsky.app/profile/${did}/post/quoted3k`, fetcher)
        ).rejects.toThrow('has disabled quotes')
    })

    it('refuses a post the AppView marks as closed to embedding', async () => {
        const { fetcher } = appView({
            '/xrpc/app.bsky.feed.getPosts': () => posts({ embeddingDisabled: true }),
        })
        await expect(
            resolveBlueskyQuote(`https://bsky.app/profile/${did}/post/quoted3k`, fetcher)
        ).rejects.toThrow('has disabled quotes')
    })

    it('reports missing accounts and posts', async () => {
        const missingAccount = appView({
            '/xrpc/com.atproto.identity.resolveHandle': () =>
                Response.json({ error: 'InvalidRequest' }, { status: 400 }),
        })
        await expect(
            resolveBlueskyQuote(
                'https://bsky.app/profile/nobody.bsky.social/post/quoted3k',
                missingAccount.fetcher
            )
        ).rejects.toThrow('account could not be found')
        const missingPost = appView({
            '/xrpc/app.bsky.feed.getPosts': () => Response.json({ posts: [] }),
        })
        await expect(
            resolveBlueskyQuote(
                `https://bsky.app/profile/${did}/post/quoted3k`,
                missingPost.fetcher
            )
        ).rejects.toThrow('post could not be found')
    })
})

function agent() {
    const records: Record<string, unknown>[] = []
    return {
        records,
        agent: {
            did: 'did:plc:owner',
            uploadBlob: async () => ({
                data: { blob: { ref: { $link: 'bafk1' }, mimeType: 'image/png', size: 5 } },
            }),
            post: async (record: Record<string, unknown>) => {
                records.push(record)
                return { uri: 'at://did:plc:owner/app.bsky.feed.post/3knew', cid }
            },
        } as unknown as BlueskyPublisherAgent,
    }
}

describe('Bluesky quote publication', () => {
    it('embeds the quoted record on a text post', async () => {
        const fixture = agent()
        const outcome = await createBlueskyPublisher({ agent: fixture.agent }).publish({
            text: 'Quoting',
            media: [],
            quote: { uri, cid },
        })
        expect(outcome.type).toBe('published')
        expect(fixture.records[0]!.embed).toEqual({
            $type: 'app.bsky.embed.record',
            record: { uri, cid },
        })
    })

    it('wraps images and the quote in recordWithMedia', async () => {
        const fixture = agent()
        const bytes = new TextEncoder().encode('image')
        await createBlueskyPublisher({ agent: fixture.agent }).publish({
            text: 'Quoting with a picture',
            media: [
                {
                    contentType: 'image/png',
                    size: bytes.byteLength,
                    stream: new Blob([bytes]).stream(),
                    accessibilityText: 'Picture',
                },
            ],
            quote: { uri, cid },
        })
        expect(fixture.records[0]!.embed).toMatchObject({
            $type: 'app.bsky.embed.recordWithMedia',
            record: { $type: 'app.bsky.embed.record', record: { uri, cid } },
            media: { $type: 'app.bsky.embed.images' },
        })
    })

    it('refuses a quote with a link card before writing', async () => {
        const fixture = agent()
        const outcome = await createBlueskyPublisher({ agent: fixture.agent }).publish({
            text: 'Both',
            media: [],
            quote: { uri, cid },
            external: { uri: 'https://example.com', title: 'Example', description: '' },
        })
        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(fixture.records).toHaveLength(0)
    })

    it('maps a refused quote to the author-facing reason', async () => {
        const outcome = await createBlueskyPublisher({
            agent: {
                did: 'did:plc:owner',
                uploadBlob: async () => {
                    throw new Error('Unexpected upload')
                },
                post: async () => {
                    throw Object.assign(new Error('Record embedding is disabled by postgate'), {
                        status: 400,
                    })
                },
            } as unknown as BlueskyPublisherAgent,
        }).publish({ text: 'Quote', media: [], quote: { uri, cid } })
        expect(outcome).toMatchObject({ type: 'permanent_failure' })
        expect(outcome.type === 'permanent_failure' && outcome.errorMessage).toContain(
            'disabled quotes'
        )
    })
})

describe('Bluesky quote authoring', () => {
    it('declares the quote field on its own execution revision', () => {
        expect(blueskyQuoteChannelProfile.execution).toMatchObject({
            revision: BLUESKY_QUOTE_EXECUTION_CONTRACT_REVISION,
        })
        expect(
            (blueskyQuoteChannelProfile.contentSchema as { properties: object }).properties
        ).toHaveProperty('quoteUrl')
    })

    it('reports invalid links and link cards beside a quote', () => {
        const validate = (content: Record<string, unknown>) =>
            blueskyChannelProfileValidationAdapter
                .validate(blueskyQuoteChannelProfile, content)
                .map(issue => issue.code)
        expect(validate({ text: 'Hi', quoteUrl: 'https://example.com/x' })).toEqual([
            'quote.url_invalid',
        ])
        expect(
            validate({
                text: 'Hi',
                quoteUrl: `https://bsky.app/profile/${did}/post/3kq`,
                external: { uri: 'https://example.com', title: 'Example', description: '' },
            })
        ).toEqual(['quote.combination'])
        expect(
            validate({ text: 'Hi', quoteUrl: `https://bsky.app/profile/${did}/post/3kq` })
        ).toEqual([])
    })
})
