/**
 * A Mastodon server and the public Bluesky feed, as far as bringing past posts reads them. They
 * answer on the loopback receiver of the browser tests, in the shapes of the real ones.
 */

export const fakeBlueskyDid = 'did:plc:ada'
/** A Mastodon account that answers slowly and has much to say, to follow an import. */
export const slowMastodonAccount = '77'

const hour = 60 * 60 * 1_000
const ago = (hours: number) => new Date(Date.now() - hours * hour).toISOString()
const common = 'The autumn issue is out, with twelve pages on tides.'

const status = (origin: string, account: string, id: number, change: object = {}) => ({
    id: String(id),
    created_at: ago((200 - id) * 24),
    in_reply_to_id: null,
    in_reply_to_account_id: null,
    sensitive: false,
    spoiler_text: '',
    visibility: 'public',
    language: 'en',
    url: `${origin}/@ada/${id}`,
    replies_count: 1,
    reblogs_count: 2,
    favourites_count: 14,
    content: `<p>Note ${id} from the coast</p>`,
    reblog: null,
    media_attachments: [],
    account: { id: account, acct: 'ada' },
    ...change,
})

function mastodonTimeline(origin: string, account: string) {
    if (account === slowMastodonAccount)
        return Array.from({ length: 120 }, (_, at) =>
            status(origin, account, 199 - at, { created_at: ago(at + 1) })
        )
    const own = { in_reply_to_account_id: account }
    return [
        status(origin, account, 199, {
            content: `<p>${common} <a href="https://example.com/autumn"><span class="invisible">https://</span><span>example.com/autumn</span></a> <a href="${origin}/tags/tides" class="mention hashtag">#<span>tides</span></a></p>`,
        }),
        status(origin, account, 198, { content: '', reblog: { id: '1', content: '<p>Other</p>' } }),
        status(origin, account, 197, {
            in_reply_to_id: '196',
            ...own,
            content: '<p>And the second part.</p>',
        }),
        status(origin, account, 196, { content: '<p>A thread in two parts.</p>' }),
        status(origin, account, 195, {
            visibility: 'private',
            content: '<p>For followers only.</p>',
        }),
        status(origin, account, 194, {
            content: '<p>The harbour at noon.</p>',
            media_attachments: [
                {
                    id: '1',
                    type: 'image',
                    url: `${origin}/identity/icon.png`,
                    preview_url: `${origin}/identity/icon.png`,
                    description: 'A small harbour',
                },
            ],
        }),
        status(origin, account, 193, {
            in_reply_to_id: '5',
            in_reply_to_account_id: '9',
            content: '<p>@bob Thanks!</p>',
        }),
    ]
}

function blueskyFeed(origin: string) {
    const uri = (rkey: string, did = fakeBlueskyDid) => `at://${did}/app.bsky.feed.post/${rkey}`
    const item = (rkey: string, days: number, record: object, post: object = {}) => ({
        post: {
            uri: uri(rkey),
            cid: `cid-${rkey}`,
            author: { did: fakeBlueskyDid, handle: 'ada.test', labels: [] },
            record: { $type: 'app.bsky.feed.post', createdAt: ago(days * 24 + 1), ...record },
            indexedAt: ago(days * 24 + 1),
            likeCount: 9,
            replyCount: 0,
            repostCount: 1,
            quoteCount: 0,
            ...post,
        },
    })
    return [
        item('common', 1, { text: common }),
        {
            ...item(
                'shared',
                2,
                { text: 'Not hers' },
                {
                    uri: uri('shared', 'did:plc:bob'),
                    author: { did: 'did:plc:bob', handle: 'bob.test' },
                }
            ),
            reason: { $type: 'app.bsky.feed.defs#reasonRepost' },
        },
        item(
            'boat',
            4,
            { text: 'Low water, seen from the pier.' },
            {
                embed: {
                    $type: 'app.bsky.embed.images#view',
                    images: [
                        {
                            thumb: `${origin}/identity/icon.png`,
                            fullsize: `${origin}/identity/icon.png`,
                            alt: 'A pier',
                        },
                    ],
                },
            }
        ),
    ]
}

/** The answer of a fake network, or null for the other paths of the receiver. */
export async function answerAsNetwork(request: Request): Promise<Response | null> {
    const url = new URL(request.url)
    if (request.method !== 'GET') return null
    const account = /^\/api\/v1\/accounts\/(\d+)\/statuses$/.exec(url.pathname)?.[1]
    if (account !== undefined) {
        if (account === slowMastodonAccount) await Bun.sleep(1_500)
        const before = Number(url.searchParams.get('max_id') ?? Infinity)
        const authorized = request.headers.get('authorization') !== null
        return Response.json(
            mastodonTimeline(url.origin, account)
                .filter(item => Number(item.id) < before)
                .filter(item => authorized || item.visibility === 'public')
                .slice(0, Number(url.searchParams.get('limit') ?? 20))
        )
    }
    if (url.pathname === '/xrpc/app.bsky.feed.getAuthorFeed')
        return Response.json({
            feed:
                url.searchParams.get('actor') === fakeBlueskyDid && !url.searchParams.has('cursor')
                    ? blueskyFeed(url.origin)
                    : [],
        })
    return null
}
