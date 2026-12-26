import type { PastMessage } from '@postdot/core'
import { X_API_BASE_URL } from '@postdot/x'
import { decodeHTML } from 'entities'

import {
    historyCounts,
    historyDate,
    historyInvalid,
    historyJson,
    historyList,
    historyMessage,
    historyReconnect,
    historyRecord,
    historyText,
    historyUrl,
    type HistoryReader,
} from '../history-contract'
import { xMeteredReadsEnabled } from './read-access'
import { prepareXAccessToken } from './removal'

/** The words of a post with whole addresses, and without the one that stands for its pictures. */
function readText(post: Record<string, unknown>): string {
    const long = historyRecord(post.note_tweet)
    const source = long ?? post
    let text = historyText(source.text)
    for (const link of [
        ...historyList(historyRecord(source.entities)?.urls),
        ...historyList(historyRecord(post.entities)?.urls),
    ]) {
        const short = historyText(link.url)
        const whole = historyText(link.expanded_url)
        if (short === '') continue
        text = text.replaceAll(short, historyText(link.media_key) === '' ? whole || short : '')
    }
    return decodeHTML(text).trim()
}

function readPost(
    post: Record<string, unknown>,
    accountId: string,
    media: ReadonlyMap<string, Record<string, unknown>>
): PastMessage | null {
    const externalId = historyText(post.id)
    const publishedAt = historyDate(post.created_at)
    if (externalId === '' || publishedAt === null) return null
    const references = historyList(post.referenced_tweets)
    const parent = historyText(references.find(item => item.type === 'replied_to')?.id)
    const keys = historyRecord(post.attachments)?.media_keys
    const files = historyList(Array.isArray(keys) ? keys.map(key => media.get(String(key))) : [])
    return historyMessage({
        externalId,
        externalUrl: `https://x.com/i/web/status/${externalId}`,
        text: readText(post),
        publishedAt,
        repost: references.some(item => item.type === 'retweeted'),
        quote: references.some(item => item.type === 'quoted'),
        replyTo:
            parent === ''
                ? null
                : { externalId: parent, own: post.in_reply_to_user_id === accountId },
        pictures: files.flatMap(file => {
            const url = historyUrl(file.type === 'photo' ? file.url : file.preview_image_url)
            const alt = historyText(file.alt_text).trim()
            return url === null ? [] : [{ url, description: alt === '' ? null : alt }]
        }),
        video: files.some(file => file.type !== 'photo'),
        metrics: historyCounts({ ...historyRecord(post.public_metrics) }),
    })
}

/**
 * https://docs.x.com/x-api/users/get-posts. Every post read is billed, so the import names its
 * largest number first, and reposts are left on X rather than read and dropped.
 */
export const xHistory: HistoryReader = {
    id: 'x',
    pageSize: 100,
    smallestPage: 5,
    billed: true,
    provenance: 'x_api',
    async unsupported({ connection, projectId, publisher }) {
        if (!connection.scopes.includes('tweet.read')) return 'wider_authorization'
        return (await xMeteredReadsEnabled(publisher, projectId, connection.credentialId))
            ? null
            : 'billed_reads_off'
    },
    async read(input) {
        const { connection, projectId, publisher } = input
        const access = await prepareXAccessToken({
            publisher,
            projectId,
            credentialId: connection.credentialId,
            forceRefresh: false,
            now: input.now(),
            signal: input.signal,
        })
        if (access.kind === 'failed')
            return access.outcome.type === 'retryable_failure'
                ? { kind: 'again', problem: 'unavailable' }
                : historyReconnect
        const url = new URL(`${X_API_BASE_URL}/2/users/${connection.externalAccountId}/tweets`)
        for (const [name, value] of Object.entries({
            max_results: String(input.limit),
            exclude: 'retweets',
            'tweet.fields':
                'created_at,text,note_tweet,entities,public_metrics,referenced_tweets,in_reply_to_user_id,attachments',
            expansions: 'attachments.media_keys',
            'media.fields': 'type,url,preview_image_url,alt_text',
            ...(input.cursor === null ? {} : { pagination_token: input.cursor }),
            ...(input.since === null
                ? {}
                : { start_time: new Date(input.since).toISOString().replace(/\.\d+Z$/, 'Z') }),
        }))
            url.searchParams.set(name, value)
        const answer = await historyJson(input, url, {
            headers: { authorization: `Bearer ${access.accessToken}` },
        })
        if (answer.kind !== 'json') return answer
        const body = historyRecord(answer.body)
        const meta = historyRecord(body?.meta)
        if (body === null || meta === null) return historyInvalid
        const media = new Map(
            historyList(historyRecord(body.includes)?.media).map(
                file => [historyText(file.media_key), file] as const
            )
        )
        const posts = historyList(body.data)
        const next = historyText(meta.next_token)
        return {
            kind: 'page',
            messages: posts.flatMap(post => {
                const read = readPost(post, connection.externalAccountId, media)
                return read === null ? [] : [read]
            }),
            cursor: next === '' ? null : next,
            read: posts.length,
        }
    },
}
