import { BLUESKY_PUBLIC_API_ORIGIN } from '@postdot/bluesky'
import type { PastMessage, PastPicture } from '@postdot/core'

import {
    historyCounts,
    historyDate,
    historyInvalid,
    historyJson,
    historyList,
    historyMessage,
    historyRecord,
    historyText,
    historyUrl,
    type HistoryReader,
} from '../history-contract'

const addressOf = (uri: string) => /^at:\/\/(did:[^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(uri)

/** The text with whole addresses: the network shortens them and keeps the rest beside, by bytes. */
export function blueskyText(record: Record<string, unknown>): string {
    let bytes = new TextEncoder().encode(historyText(record.text))
    const links = historyList(record.facets)
        .flatMap(facet => {
            const index = historyRecord(facet.index)
            const uri = historyList(facet.features)
                .filter(feature => feature.$type === 'app.bsky.richtext.facet#link')
                .map(feature => historyUrl(feature.uri))[0]
            const start = Number(index?.byteStart)
            const end = Number(index?.byteEnd)
            return uri && start >= 0 && end > start && end <= bytes.length
                ? [{ start, end, uri }]
                : []
        })
        .sort((one, other) => other.start - one.start)
    let before = bytes.length
    for (const { end, start, uri } of links) {
        if (end > before) continue
        before = start
        bytes = Buffer.concat([
            bytes.subarray(0, start),
            new TextEncoder().encode(uri),
            bytes.subarray(end),
        ])
    }
    return new TextDecoder().decode(bytes)
}

const picture = (url: unknown, alt: unknown): PastPicture[] => {
    const address = historyUrl(url)
    const description = historyText(alt).trim()
    return address === null
        ? []
        : [{ url: address, description: description === '' ? null : description }]
}

function readEmbed(value: unknown) {
    const embed = historyRecord(value)
    const type = historyText(embed?.$type)
    const quote = type.startsWith('app.bsky.embed.record')
    // A quote with pictures keeps them one level down.
    const media = type.startsWith('app.bsky.embed.recordWithMedia')
        ? historyRecord(embed?.media)
        : embed
    const kind = historyText(media?.$type)
    return {
        quote,
        video: kind.startsWith('app.bsky.embed.video'),
        link: kind.startsWith('app.bsky.embed.external')
            ? historyUrl(historyRecord(media?.external)?.uri)
            : null,
        pictures: kind.startsWith('app.bsky.embed.video')
            ? picture(media?.thumbnail, media?.alt)
            : historyList(media?.images).flatMap(image => picture(image.fullsize, image.alt)),
    }
}

function readItem(item: Record<string, unknown>, did: string): PastMessage | null {
    const post = historyRecord(item.post)
    const record = historyRecord(post?.record)
    const uri = historyText(post?.uri)
    const address = addressOf(uri)
    const written = historyDate(record?.createdAt)
    const indexed = historyDate(post?.indexedAt)
    if (post === null || record === null || address === null || (written ?? indexed) === null)
        return null
    const author = historyRecord(post.author)
    const reply = historyRecord(record.reply)
    const parent = historyText(historyRecord(reply?.parent)?.uri)
    const root = historyText(historyRecord(reply?.root)?.uri)
    const { link, pictures, quote, video } = readEmbed(post.embed)
    const text = blueskyText(record)
    // An account can ask that people who are not signed in do not see it.
    const hidden = historyList(author?.labels).some(label => label.val === '!no-unauthenticated')
    return historyMessage({
        externalId: uri,
        externalUrl: `https://bsky.app/profile/${address[1]}/post/${address[2]}`,
        // The address of a card is often left out of the words.
        text: link === null || text.includes(link) ? text : `${text}\n\n${link}`.trim(),
        // A date in the future, or before the network, is the word of the client alone.
        publishedAt: Math.min(written ?? Infinity, indexed ?? Infinity),
        visibility: hidden ? 'restricted' : 'public',
        repost:
            historyText(historyRecord(item.reason)?.$type) === 'app.bsky.feed.defs#reasonRepost' ||
            historyText(author?.did) !== did,
        quote,
        replyTo:
            parent === ''
                ? null
                : {
                      externalId: parent,
                      own: addressOf(parent)?.[1] === did && addressOf(root)?.[1] === did,
                  },
        pictures,
        video,
        metrics: historyCounts({
            likeCount: post.likeCount,
            replyCount: post.replyCount,
            repostCount: post.repostCount,
            quoteCount: post.quoteCount,
            bookmarkCount: post.bookmarkCount,
        }),
    })
}

/**
 * The public feed of the account, as everybody reads it: Bluesky has no private posts, so no
 * authorization is spent on it. Lexicon `app.bsky.feed.getAuthorFeed`.
 */
export const blueskyHistory: HistoryReader = {
    id: 'bluesky',
    pageSize: 50,
    provenance: 'bluesky.appview.getPosts',
    async read(input) {
        const did = input.connection.externalAccountId
        const url = new URL('/xrpc/app.bsky.feed.getAuthorFeed', BLUESKY_PUBLIC_API_ORIGIN)
        url.searchParams.set('actor', did)
        url.searchParams.set('limit', String(input.limit))
        url.searchParams.set('filter', 'posts_and_author_threads')
        url.searchParams.set('includePins', 'false')
        if (input.cursor !== null) url.searchParams.set('cursor', input.cursor)
        const answer = await historyJson(input, url)
        if (answer.kind !== 'json')
            return answer.kind === 'again' && answer.status === 400 && input.cursor !== null
                ? { kind: 'cursor_lost' }
                : answer
        const body = historyRecord(answer.body)
        if (body === null || !Array.isArray(body.feed)) return historyInvalid
        const feed = historyList(body.feed)
        const cursor = historyText(body.cursor)
        return {
            kind: 'page',
            messages: feed.flatMap(item => readItem(item, did) ?? []),
            cursor: cursor === '' || cursor === input.cursor ? null : cursor,
            read: feed.length,
        }
    },
}
