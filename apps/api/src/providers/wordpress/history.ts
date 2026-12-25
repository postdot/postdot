import type { PastMessage } from '@postdot/core'
import {
    createWordPressBasicAuthorization,
    normalizeWordPressSiteUrl,
    parseWordPressCredentials,
} from '@postdot/wordpress'

import {
    historyDate,
    historyInvalid,
    historyJson,
    historyList,
    historyMessage,
    historyReconnect,
    historyRecord,
    historyText,
    historyToken,
    historyUrl,
    type HistoryReader,
} from '../history-contract'
import { historyPlainText } from '../history-html'

/** https://developer.wordpress.org/rest-api/reference/posts/ and /using-the-rest-api/pagination/ */
export const wordpressHistory: HistoryReader = {
    id: 'wordpress',
    pageSize: 25,
    provenance: 'wordpress.rest.posts',
    async read(input) {
        const { connection } = input
        const credentials = parseWordPressCredentials((await historyToken(input)) ?? '')
        if (credentials === null || connection.endpointUrl === null) return historyReconnect
        const page = Number(input.cursor ?? '1')
        const url = new URL(
            `${normalizeWordPressSiteUrl(connection.endpointUrl)}/wp-json/wp/v2/posts`
        )
        for (const [name, value] of Object.entries({
            author: connection.externalAccountId,
            status: 'publish',
            // Says whether a password protects it, which the public answer leaves out.
            context: 'edit',
            orderby: 'date',
            order: 'desc',
            per_page: String(input.limit),
            page: String(page),
            _embed: 'wp:featuredmedia',
            ...(input.since === null ? {} : { after: new Date(input.since).toISOString() }),
        }))
            url.searchParams.set(name, value)
        const answer = await historyJson(input, url, {
            headers: {
                authorization: createWordPressBasicAuthorization(
                    credentials.username,
                    credentials.applicationPassword
                ),
            },
        })
        if (answer.kind !== 'json') {
            const code = historyRecord(answer.body)?.code
            // One page past the last answers 400 rather than an empty list.
            return code === 'rest_post_invalid_page_number'
                ? { kind: 'page', messages: [], cursor: null, read: 0 }
                : answer
        }
        if (!Array.isArray(answer.body)) return historyInvalid
        const posts = historyList(answer.body)
        const messages: PastMessage[] = []
        for (const post of posts) {
            const publishedAt = historyDate(`${historyText(post.date_gmt)}Z`)
            if (typeof post.id !== 'number' || publishedAt === null) continue
            const html = historyText(historyRecord(post.content)?.rendered)
            const title = historyText(historyRecord(post.title)?.rendered)
            const cover = historyList(historyRecord(post._embedded)?.['wp:featuredmedia'])[0]
            const picture = historyUrl(cover?.source_url)
            const slug = historyText(post.slug)
            const excerpt = await historyPlainText(historyText(historyRecord(post.excerpt)?.raw))
            messages.push(
                historyMessage({
                    externalId: String(post.id),
                    externalUrl: historyUrl(post.link),
                    title: await historyPlainText(title),
                    text: html,
                    plain: await historyPlainText(html),
                    publishedAt,
                    visibility:
                        historyText(post.password) === '' && post.status === 'publish'
                            ? 'public'
                            : 'restricted',
                    pictures:
                        picture === null
                            ? []
                            : [{ url: picture, description: historyText(cover?.alt_text) }],
                    options: {
                        status: 'publish',
                        ...(slug === '' ? {} : { slug }),
                        ...(excerpt === '' ? {} : { excerpt }),
                    },
                })
            )
        }
        const pages = Number(answer.headers.get('x-wp-totalpages') ?? NaN)
        const more = Number.isFinite(pages) ? page < pages : posts.length >= input.limit
        return {
            kind: 'page',
            messages,
            cursor: more ? String(page + 1) : null,
            read: posts.length,
        }
    },
}
