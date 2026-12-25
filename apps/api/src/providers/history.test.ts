// cspell:ignore xrpc bafy tid Privée
import { describe, expect, test } from 'bun:test'

import type { PublisherConnection } from '@postdot/db'

import type { PublisherRuntime } from '../modules/publishers/runtime'
import { blueskyText } from './bluesky/history'
import { historyPauseUntil, type HistoryRead, type HistoryRequest } from './history-contract'
import { historyPlainText } from './history-html'
import { historyReader } from './history-registry'

const at = '2026-03-01T10:00:00.000Z'
const now = Date.parse('2026-04-01T00:00:00.000Z')

interface Call {
    readonly url: URL
    readonly headers: Headers
    readonly body: Record<string, unknown> | null
}

/** Reads one page of a network that gives this answer. */
async function read(
    network: string,
    answer: unknown | ((url: URL) => unknown),
    more: Partial<Omit<HistoryRequest, 'connection'>> & {
        connection?: Partial<PublisherConnection>
        token?: string
    } = {}
) {
    const reader = historyReader(network)
    if (typeof reader === 'string') throw new Error(`${network} has no history`)
    const calls: Call[] = []
    const credential = {
        state: 'active',
        externalAccountId: '42',
        providerApplicationId: 'app',
        expiresAt: null,
        scopes: [
            'https://www.googleapis.com/auth/youtube.upload',
            'https://www.googleapis.com/auth/youtube.readonly',
        ],
    }
    const secrets = {
        accessToken: more.token ?? 'token',
        refreshToken: null,
        providerSession: null,
    }
    const far = { ...credential, expiresAt: now + 86_400_000 }
    const publisher = {
        credentialStore: {
            resolvePublisherCredentialSecrets: async () => secrets,
            getPublisherCredential: async () => credential,
            withPublisherCredentialRefresh: async (
                _project: string,
                _credential: string,
                use: (context: unknown) => unknown
            ) => use({ credential: far, secrets, now: () => now }),
        },
        resolveYouTubeApplication: async () => ({ applicationId: 'app' }),
        resolveXOAuth: async () => undefined,
    } as unknown as PublisherRuntime
    const result = await reader.read({
        publisher,
        projectId: 'project',
        signal: new AbortController().signal,
        now: () => now,
        cursor: null,
        limit: reader.pageSize,
        since: null,
        fetcher: async (input, init) => {
            const url = new URL(String(input))
            calls.push({
                url,
                headers: new Headers(init?.headers),
                body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
            })
            const given = typeof answer === 'function' ? answer(url) : answer
            return given instanceof Response ? given : Response.json(given)
        },
        ...more,
        connection: {
            credentialId: 'credential',
            externalAccountId: '42',
            externalAccountName: 'ada',
            endpointUrl: 'https://site.example',
            destination: null,
            scopes: ['read'],
            ...more.connection,
        } as PublisherConnection,
    })
    return { result, calls }
}
const page = (result: HistoryRead) => {
    if (result.kind !== 'page') throw new Error(`Expected a page, got ${JSON.stringify(result)}`)
    return result
}

/** The example of https://docs.joinmastodon.org/entities/Status/, cut to what matters. */
const status = (id: string, change: Record<string, unknown> = {}) => ({
    id,
    created_at: at,
    in_reply_to_id: null,
    in_reply_to_account_id: null,
    sensitive: false,
    spoiler_text: '',
    visibility: 'public',
    language: 'en',
    uri: `https://site.example/users/ada/statuses/${id}`,
    url: `https://site.example/@ada/${id}`,
    replies_count: 5,
    reblogs_count: 6,
    favourites_count: 11,
    content:
        '<p>One &amp; two</p><p><a href="https://example.com/a/long/one"><span class="invisible">https://</span><span class="ellipsis">example.com/a</span><span class="invisible">/long/one</span></a></p>',
    reblog: null,
    media_attachments: [],
    quote: null,
    poll: null,
    ...change,
})

describe('Mastodon', () => {
    test('reads a status with its words, its counts and who can read it', async () => {
        const { calls, result } = await read('mastodon', [
            status('9'),
            status('8', {
                visibility: 'private',
                spoiler_text: 'Spoiler',
                in_reply_to_id: '7',
                in_reply_to_account_id: '42',
                media_attachments: [
                    {
                        type: 'image',
                        url: 'https://f/1.jpg',
                        preview_url: 'https://f/s.jpg',
                        description: 'A boat',
                    },
                    {
                        type: 'video',
                        url: 'https://f/2.mp4',
                        preview_url: 'https://f/2.jpg',
                        description: null,
                    },
                ],
            }),
            status('6', { in_reply_to_id: '1', in_reply_to_account_id: '77' }),
            status('5', {
                content:
                    '<p class="quote-inline">RE: <a href="https://o/1">https://o/1</a></p><p>Mine</p>',
                quote: { state: 'accepted', quoted_status: {} },
            }),
        ])
        const { cursor, messages, read: count } = page(result)
        expect(calls[0]!.url.pathname).toBe('/api/v1/accounts/42/statuses')
        expect(calls[0]!.headers.get('authorization')).toBe('Bearer token')
        expect({ cursor, count }).toEqual({ cursor: '5', count: 4 })
        expect(messages[0]).toMatchObject({
            externalId: '9',
            externalUrl: 'https://site.example/@ada/9',
            text: 'One & two\n\nhttps://example.com/a/long/one',
            publishedAt: Date.parse(at),
            visibility: 'public',
            metrics: { favourites_count: 11, reblogs_count: 6, replies_count: 5 },
            metricsSubject: 'https://site.example/api/v1/statuses/9',
        })
        expect(messages[1]).toMatchObject({
            visibility: 'restricted',
            replyTo: { externalId: '7', own: true },
            options: { visibility: 'private', spoilerText: 'Spoiler' },
            pictures: [
                { url: 'https://f/1.jpg', description: 'A boat' },
                { url: 'https://f/2.jpg', description: null },
            ],
            video: true,
        })
        expect(messages[2]!.replyTo).toEqual({ externalId: '1', own: false })
        expect(messages[3]).toMatchObject({ quote: true, text: 'Mine' })
    })

    test('ends on an empty page, and reads only public posts without the permission', async () => {
        const { calls, result } = await read('mastodon', [], {
            cursor: '5',
            connection: { scopes: ['read:accounts', 'write'] },
        })
        expect(page(result).cursor).toBeNull()
        expect(calls[0]!.url.searchParams.get('max_id')).toBe('5')
        expect(calls[0]!.headers.get('authorization')).toBeNull()
    })
})

describe('Bluesky', () => {
    const did = 'did:plc:ada'
    const uri = (rkey: string, who = did) => `at://${who}/app.bsky.feed.post/${rkey}`
    const item = (rkey: string, record: object, post: object = {}, more: object = {}) => ({
        post: {
            uri: uri(rkey),
            cid: 'bafy',
            author: { did, handle: 'ada.test', labels: [] },
            record: { $type: 'app.bsky.feed.post', createdAt: at, text: 'Words', ...record },
            indexedAt: at,
            likeCount: 3,
            replyCount: 0,
            repostCount: 1,
            quoteCount: 0,
            ...post,
        },
        ...more,
    })

    test('reads the public feed: a thread, a repost, pictures, a card', async () => {
        const reply = (parent: string, root: string) => ({
            reply: { parent: { uri: parent, cid: 'c' }, root: { uri: root, cid: 'c' } },
        })
        const { calls, result } = await read(
            'bluesky',
            {
                cursor: 'next',
                feed: [
                    item('c', reply(uri('b'), uri('a'))),
                    item('d', reply(uri('x', 'did:plc:bob'), uri('x', 'did:plc:bob'))),
                    item(
                        'r',
                        {},
                        { uri: uri('r', 'did:plc:bob'), author: { did: 'did:plc:bob' } },
                        { reason: { $type: 'app.bsky.feed.defs#reasonRepost' } }
                    ),
                    item(
                        'a',
                        {},
                        {
                            embed: {
                                $type: 'app.bsky.embed.images#view',
                                images: [
                                    {
                                        fullsize: 'https://cdn/1@jpeg',
                                        thumb: 'https://t',
                                        alt: 'A boat',
                                    },
                                ],
                            },
                        }
                    ),
                    item(
                        'e',
                        {},
                        {
                            embed: {
                                $type: 'app.bsky.embed.external#view',
                                external: { uri: 'https://example.com/card', title: 'Card' },
                            },
                        }
                    ),
                ],
            },
            { connection: { externalAccountId: did } }
        )
        const { cursor, messages } = page(result)
        expect(calls[0]!.url.searchParams.get('actor')).toBe(did)
        expect(calls[0]!.headers.get('authorization')).toBeNull()
        expect(cursor).toBe('next')
        expect(messages.map(message => message.replyTo)).toEqual([
            { externalId: uri('b'), own: true },
            { externalId: uri('x', 'did:plc:bob'), own: false },
            null,
            null,
            null,
        ])
        expect(messages.map(message => message.repost)).toEqual([false, false, true, false, false])
        expect(messages[3]).toMatchObject({
            externalId: uri('a'),
            externalUrl: `https://bsky.app/profile/${did}/post/a`,
            pictures: [{ url: 'https://cdn/1@jpeg', description: 'A boat' }],
            metrics: { likeCount: 3, repostCount: 1 },
        })
        expect(messages[4]!.text).toBe('Words\n\nhttps://example.com/card')
    })

    test('writes whole addresses back, whatever comes before them', () => {
        const text = 'Été 🌊 example.com/a… ok'
        const byteStart = Buffer.byteLength('Été 🌊 ')
        expect(
            blueskyText({
                text,
                facets: [
                    {
                        index: {
                            byteStart,
                            byteEnd: byteStart + Buffer.byteLength('example.com/a…'),
                        },
                        features: [
                            {
                                $type: 'app.bsky.richtext.facet#link',
                                uri: 'https://example.com/a/b',
                            },
                        ],
                    },
                ],
            })
        ).toBe('Été 🌊 https://example.com/a/b ok')
    })

    test('keeps an account that hides from visitors off public pages', async () => {
        const author = { did, labels: [{ val: '!no-unauthenticated', src: did }] }
        const { result } = await read(
            'bluesky',
            { feed: [item('a', {}, { author })] },
            {
                connection: { externalAccountId: did },
            }
        )
        expect(page(result).messages[0]!.visibility).toBe('restricted')
    })
})

test('Misskey tells a repost from a quote, and never brings a private note', async () => {
    const note = (id: string, change: object = {}) => ({
        id,
        createdAt: at,
        text: 'Words',
        cw: null,
        visibility: 'public',
        localOnly: false,
        replyId: null,
        renoteId: null,
        files: [],
        ...change,
    })
    const { calls, result } = await read('misskey', [
        note('9', {
            cw: 'Careful',
            files: [
                { type: 'image/png', url: 'https://f/1.png', thumbnailUrl: null, comment: 'Alt' },
            ],
        }),
        note('8', { renoteId: '1', text: null }),
        note('7', { renoteId: '1' }),
        note('6', { visibility: 'specified' }),
        note('5', { visibility: 'followers', replyId: '9', reply: { userId: '42' } }),
    ])
    expect(calls[0]!.body).toMatchObject({ i: 'token', userId: '42', withReplies: true })
    const { cursor, messages } = page(result)
    expect(cursor).toBe('5')
    expect(messages[0]).toMatchObject({
        externalUrl: 'https://site.example/notes/9',
        options: { cw: 'Careful' },
        pictures: [{ description: 'Alt' }],
    })
    expect(messages.map(({ quote, repost }) => [repost, quote])).toEqual([
        [false, false],
        [true, true],
        [false, true],
        [false, false],
        [false, false],
    ])
    expect(messages[3]!.visibility).toBe('direct')
    expect(messages[4]).toMatchObject({
        visibility: 'restricted',
        replyTo: { externalId: '9', own: true },
    })
})

test('Pixelfed answers as Mastodon does, with the token of the account', async () => {
    const { calls, result } = await read('pixelfed', [
        status('9', { url: 'https://site.example/p/ada/9' }),
    ])
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer token')
    expect(page(result).messages[0]!.externalUrl).toBe('https://site.example/p/ada/9')
})

describe('places for articles', () => {
    test('DEV.to', async () => {
        const { calls, result } = await read(
            'devto',
            [
                {
                    id: 7,
                    title: 'Title',
                    description: 'Short',
                    url: 'https://dev.to/ada/7',
                    published_at: at,
                    cover_image: 'https://f/c.png',
                    tag_list: ['web'],
                    body_markdown: '# Hello',
                    comments_count: 2,
                    public_reactions_count: 4,
                    page_views_count: 90,
                },
            ],
            { limit: 1 }
        )
        expect(calls[0]!.headers.get('api-key')).toBe('token')
        expect(page(result)).toMatchObject({
            cursor: '2',
            messages: [
                {
                    externalId: '7',
                    title: 'Title',
                    text: '# Hello',
                    metrics: { comments: 2, reactions: 4, page_views: 90 },
                },
            ],
        })
    })

    test('Ghost, whose posts for members stay off public pages', async () => {
        const post = (id: string, visibility: string) => ({
            id,
            title: 'Title',
            html: '<h2>Part</h2><p>Words &amp; more</p>',
            url: `https://site.example/${id}/`,
            status: 'published',
            visibility,
            published_at: at,
            feature_image: 'https://site.example/c.jpg',
            feature_image_alt: 'Cover',
            custom_excerpt: null,
            tags: [{ name: 'News' }],
        })
        const { calls, result } = await read(
            'ghost',
            { posts: [post('a', 'public'), post('b', 'paid')], meta: { pagination: { next: 2 } } },
            { token: `${'a'.repeat(24)}:${'b'.repeat(64)}` }
        )
        expect(calls[0]!.headers.get('authorization')).toStartWith('Ghost ')
        expect(calls[0]!.url.searchParams.get('filter')).toBe('status:published')
        const { cursor, messages } = page(result)
        expect(cursor).toBe('2')
        expect(messages.map(message => message.visibility)).toEqual(['public', 'restricted'])
        expect(messages[0]!.plain).toBe('Part\n\nWords & more')
        expect(messages[0]!.text).toStartWith('<h2>')
    })

    test('WordPress, whose protected posts stay off public pages', async () => {
        const post = (id: number, password: string) => ({
            id,
            date_gmt: '2026-03-01T10:00:00',
            link: `https://site.example/${id}`,
            slug: 'slug',
            status: 'publish',
            password,
            title: { raw: 'A & B', rendered: 'A &#038; B' },
            content: { raw: '<!-- wp:paragraph -->', rendered: '<p>Words</p>' },
            excerpt: { raw: '', rendered: '' },
            _embedded: {
                'wp:featuredmedia': [{ source_url: 'https://f/c.jpg', alt_text: 'Cover' }],
            },
        })
        const { result } = await read(
            'wordpress',
            Response.json([post(1, ''), post(2, 'secret')], {
                headers: { 'x-wp-totalpages': '2' },
            }),
            {
                token: JSON.stringify({
                    username: 'ada',
                    applicationPassword: 'abcd efgh ijkl mnop qrst uvwx',
                }),
            }
        )
        const { cursor, messages } = page(result)
        expect(cursor).toBe('2')
        expect(messages.map(message => message.visibility)).toEqual(['public', 'restricted'])
        expect(messages[0]).toMatchObject({
            title: 'A & B',
            publishedAt: Date.parse(at),
            pictures: [{ url: 'https://f/c.jpg', description: 'Cover' }],
        })
    })

    test('Hashnode, whose refusals come with a status of 200', async () => {
        const node = {
            id: 'n1',
            title: 'Title',
            subtitle: null,
            url: 'https://ada.hashnode.dev/n1',
            publishedAt: at,
            content: { markdown: 'Words' },
            coverImage: null,
            tags: [{ slug: 'web' }],
        }
        const given = await read('hashnode', {
            data: {
                publication: {
                    posts: { pageInfo: { hasNextPage: true, endCursor: 'c' }, edges: [{ node }] },
                },
            },
        })
        expect(page(given.result)).toMatchObject({ cursor: 'c', messages: [{ externalId: 'n1' }] })
        const refused = await read('hashnode', {
            errors: [{ message: 'No', extensions: { code: 'UNAUTHENTICATED' } }],
        })
        expect(refused.result).toEqual({ kind: 'refused', problem: 'reconnect' })
    })
})

describe('Meta', () => {
    const paging = { cursors: { before: 'a', after: 'b' }, next: 'https://graph/next' }

    test('Threads', async () => {
        const { result } = await read(
            'threads',
            {
                data: [
                    {
                        id: '1',
                        media_type: 'CAROUSEL_ALBUM',
                        permalink: 'https://www.threads.net/@ada/post/1',
                        text: 'Words',
                        timestamp: '2026-03-01T10:00:00+0000',
                        is_quote_post: false,
                        children: {
                            data: [
                                {
                                    media_type: 'IMAGE',
                                    media_url: 'https://f/1.jpg',
                                    alt_text: 'Alt',
                                },
                                {
                                    media_type: 'VIDEO',
                                    media_url: 'https://f/2.mp4',
                                    thumbnail_url: 'https://f/2.jpg',
                                },
                            ],
                        },
                    },
                    { id: '2', media_type: 'REPOST_FACADE', timestamp: '2026-03-01T10:00:00+0000' },
                ],
                paging,
            },
            { connection: { endpointUrl: null } }
        )
        const { cursor, messages } = page(result)
        expect(cursor).toBe('b')
        expect(messages[0]!.publishedAt).toBe(Date.parse(at))
        expect(messages[0]!.pictures.map(picture => picture.url)).toEqual([
            'https://f/1.jpg',
            'https://f/2.jpg',
        ])
        expect(messages[1]!.repost).toBe(true)
    })

    test('Instagram', async () => {
        const { calls, result } = await read('instagram', {
            data: [
                {
                    id: '1',
                    caption: 'Words',
                    media_type: 'VIDEO',
                    media_url: 'https://f/1.mp4',
                    thumbnail_url: 'https://f/1.jpg',
                    permalink: 'https://www.instagram.com/reel/1/',
                    timestamp: '2026-03-01T10:00:00+0000',
                    like_count: 8,
                    comments_count: 1,
                },
            ],
            paging: { cursors: { after: 'b' } },
        })
        expect(calls[0]!.url.origin).toBe('https://graph.instagram.com')
        expect(page(result)).toMatchObject({
            cursor: null,
            messages: [
                { video: true, pictures: [{ url: 'https://f/1.jpg' }], metrics: { likes: 8 } },
            ],
        })
    })

    test('Facebook, whose posts for some people stay off public pages', async () => {
        const post = (id: string, change: object) => ({
            id: `42_${id}`,
            message: 'Words',
            created_time: '2026-03-01T10:00:00+0000',
            permalink_url: `https://www.facebook.com/42/posts/${id}`,
            privacy: { value: 'EVERYONE' },
            ...change,
        })
        const { result } = await read('facebook', {
            data: [
                post('1', {
                    attachments: {
                        data: [
                            { media_type: 'photo', media: { image: { src: 'https://f/1.jpg' } } },
                        ],
                    },
                }),
                post('2', { privacy: { value: 'CUSTOM' } }),
                post('3', { message: undefined, parent_id: '9_9' }),
                post('4', {
                    attachments: {
                        data: [{ media_type: 'link', unshimmed_url: 'https://example.com/' }],
                    },
                }),
            ],
            paging,
        })
        const { messages } = page(result)
        expect(messages[0]!.pictures).toHaveLength(1)
        expect(messages.map(message => message.visibility)).toEqual([
            'public',
            'restricted',
            'public',
            'public',
        ])
        expect(messages[2]!.repost).toBe(true)
        expect(messages[3]!.options).toEqual({ link: 'https://example.com/' })
    })

    test('says what its errors mean', async () => {
        const error = (code: number, status = 400) =>
            read('threads', () => Response.json({ error: { code } }, { status }), { cursor: 'old' })
        expect((await error(190)).result).toMatchObject({ kind: 'refused', problem: 'reconnect' })
        expect((await error(200, 403)).result).toMatchObject({ problem: 'missing_permission' })
        expect((await error(4)).result).toMatchObject({ kind: 'pause' })
        expect((await error(100)).result).toMatchObject({ kind: 'cursor_lost' })
    })
})

test('YouTube reads the uploads, and leaves out a video that waits for its hour', async () => {
    const video = (id: string, status: object) => ({
        id,
        snippet: {
            title: 'Title',
            description: 'Words',
            publishedAt: at,
            categoryId: '22',
            thumbnails: { default: { url: 'https://i/d.jpg' }, high: { url: 'https://i/h.jpg' } },
        },
        status,
    })
    const { calls, result } = await read('youtube', (url: URL) =>
        url.pathname.endsWith('/channels')
            ? { items: [{ contentDetails: { relatedPlaylists: { uploads: 'UU42' } } }] }
            : url.pathname.endsWith('/playlistItems')
              ? {
                    nextPageToken: 'p2',
                    items: ['a', 'b', 'c'].map(videoId => ({ contentDetails: { videoId } })),
                }
              : {
                    items: [
                        video('a', { privacyStatus: 'public', madeForKids: false }),
                        video('b', { privacyStatus: 'unlisted' }),
                        video('c', { privacyStatus: 'private', publishAt: '2027-01-01T00:00:00Z' }),
                    ],
                }
    )
    expect(calls.map(call => call.url.pathname.split('/').at(-1))).toEqual([
        'channels',
        'playlistItems',
        'videos',
    ])
    const { cursor, messages } = page(result)
    expect(cursor).toBe('p2')
    expect(messages.map(message => [message.externalId, message.visibility])).toEqual([
        ['a', 'public'],
        ['b', 'restricted'],
    ])
    expect(messages[0]).toMatchObject({
        externalUrl: 'https://www.youtube.com/watch?v=a',
        pictures: [{ url: 'https://i/h.jpg' }],
        options: { privacy: 'public', categoryId: '22' },
    })
})

test('Reddit and Lemmy bring only what was sent to the community of the channel', async () => {
    const post = (name: string, change: object = {}) => ({
        kind: 't3',
        data: {
            name,
            title: 'Title',
            selftext: 'Words',
            subreddit: 'Coasts',
            permalink: `/r/Coasts/comments/${name}/title/`,
            created_utc: Date.parse(at) / 1_000,
            is_self: true,
            ...change,
        },
    })
    const reddit = await read(
        'reddit',
        { data: { after: 't3_c', children: [post('t3_a'), post('t3_b', { subreddit: 'other' })] } },
        {
            connection: {
                endpointUrl: null,
                destination: { type: 'channel', id: 'coasts', name: 'r/coasts' },
            },
        }
    )
    expect(reddit.calls[0]!.url.pathname).toBe('/user/ada/submitted')
    expect(page(reddit.result)).toMatchObject({
        cursor: 't3_c',
        read: 2,
        messages: [
            {
                externalId: 't3_a',
                externalUrl: 'https://www.reddit.com/r/Coasts/comments/t3_a/title/',
                publishedAt: Date.parse(at),
            },
        ],
    })

    const view = (id: number, change: object = {}) => ({
        post: {
            id,
            name: 'Title',
            body: 'Words',
            community_id: 5,
            published: '2026-03-01T10:00:00.12',
            ...change,
        },
        community: { id: 5, visibility: 'Public' },
    })
    const lemmy = await read(
        'lemmy',
        { posts: [view(1), view(2, { community_id: 6 }), view(3, { deleted: true })] },
        { connection: { destination: { type: 'channel', id: '5', name: 'coasts' } } }
    )
    expect(page(lemmy.result).messages).toMatchObject([
        {
            externalId: '1',
            externalUrl: 'https://site.example/post/1',
            publishedAt: Date.parse('2026-03-01T10:00:00.120Z'),
        },
    ])
})

test('X asks for what it needs only, and writes whole addresses', async () => {
    const { calls, result } = await read(
        'x',
        {
            data: [
                {
                    id: '1',
                    text: 'Read &amp; see https://t.co/a https://t.co/p',
                    created_at: at,
                    entities: {
                        urls: [
                            { url: 'https://t.co/a', expanded_url: 'https://example.com/a' },
                            {
                                url: 'https://t.co/p',
                                expanded_url: 'https://x.com/p',
                                media_key: '3_1',
                            },
                        ],
                    },
                    attachments: { media_keys: ['3_1'] },
                    public_metrics: { like_count: 4, impression_count: 100 },
                },
                {
                    id: '2',
                    text: 'More',
                    created_at: at,
                    in_reply_to_user_id: '42',
                    referenced_tweets: [{ type: 'replied_to', id: '1' }],
                },
            ],
            includes: {
                media: [
                    { media_key: '3_1', type: 'photo', url: 'https://p/1.jpg', alt_text: 'A boat' },
                ],
            },
            meta: { result_count: 2, next_token: 'n' },
        },
        { limit: 7 }
    )
    expect(calls[0]!.url.searchParams.get('max_results')).toBe('7')
    expect(calls[0]!.url.searchParams.get('exclude')).toBe('retweets')
    expect(page(result)).toMatchObject({
        cursor: 'n',
        read: 2,
        messages: [
            {
                text: 'Read & see https://example.com/a',
                pictures: [{ url: 'https://p/1.jpg', description: 'A boat' }],
                metrics: { like_count: 4, impression_count: 100 },
            },
            { replyTo: { externalId: '1', own: true } },
        ],
    })
})

describe('a refusal', () => {
    test('means the same for every network', async () => {
        const answered = async (status: number, headers: Record<string, string> = {}) =>
            (await read('mastodon', new Response('{}', { status, headers }))).result
        expect(await answered(401)).toMatchObject({ kind: 'refused', problem: 'reconnect' })
        expect(await answered(403)).toMatchObject({ problem: 'missing_permission' })
        expect(await answered(429, { 'retry-after': '30' })).toMatchObject({
            kind: 'pause',
            until: now + 30_000,
        })
        expect(await answered(503)).toMatchObject({ kind: 'again' })
        expect((await read('mastodon', new Response('<html>'))).result).toMatchObject({
            kind: 'again',
            problem: 'invalid_response',
        })
    })

    test('reads the pause however the network writes it', () => {
        const until = (name: string, value: string) =>
            historyPauseUntil(new Headers({ [name]: value }), now)
        const later = now + 120_000
        expect(until('retry-after', '120')).toBe(later)
        expect(until('retry-after', new Date(later).toUTCString())).toBe(later)
        expect(until('x-ratelimit-reset', new Date(later).toISOString())).toBe(later)
        expect(until('ratelimit-reset', String(later / 1_000))).toBe(later)
        expect(until('other', '1')).toBeNull()
    })

    test('has a reason where there is no button', () => {
        for (const network of ['linkedin', 'tiktok'])
            expect(historyReader(network)).toBe('wider_authorization')
        for (const network of [
            'medium',
            'telegram',
            'discord',
            'slack',
            'matrix',
            'nostr',
            'micropub',
        ])
            expect(historyReader(network)).toBe('no_reliable_history')
    })
})

test('HTML becomes the words a person reads', async () => {
    expect(
        await historyPlainText(
            '<p>One<br>two</p><script>no()</script><ul><li>a</li><li>b</li></ul>'
        )
    ).toBe('One\ntwo\n\na\nb')
})
