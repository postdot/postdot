import { normalizeRedditApiBaseUrl, REDDIT_API_BASE_URL } from '@postdot/reddit'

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

/**
 * `GET /user/{name}/submitted` (scope `history`). A token without it is refused with a 403, which
 * the import reports as it is: Postdot does not ask for more. The channel is one subreddit, so
 * only what the account sent there comes.
 */
export const redditHistory: HistoryReader = {
    id: 'reddit',
    pageSize: 100,
    provenance: 'reddit.api.submitted',
    async read(input) {
        const { connection } = input
        const token = await historyToken(input)
        const account = connection.externalAccountName?.replace(/^\/?u\//, '') ?? ''
        const subreddit = connection.destination?.id.toLowerCase()
        if (token === null || account === '' || subreddit === undefined) return historyReconnect
        const base =
            connection.endpointUrl === null
                ? REDDIT_API_BASE_URL
                : normalizeRedditApiBaseUrl(connection.endpointUrl)
        const url = new URL(`${base}/user/${encodeURIComponent(account)}/submitted`)
        for (const [name, value] of Object.entries({
            limit: String(input.limit),
            sort: 'new',
            raw_json: '1',
            ...(input.cursor === null ? {} : { after: input.cursor }),
        }))
            url.searchParams.set(name, value)
        const answer = await historyJson(input, url, {
            headers: { authorization: `Bearer ${token}` },
        })
        if (answer.kind !== 'json') return answer
        const listing = historyRecord(historyRecord(answer.body)?.data)
        if (listing === null || !Array.isArray(listing.children)) return historyInvalid
        const posts = historyList(historyList(listing.children).map(item => item.data))
        const after = historyText(listing.after)
        return {
            kind: 'page',
            messages: posts.flatMap(post => {
                const externalId = historyText(post.name)
                const publishedAt = historyDate(Number(post.created_utc) * 1_000)
                if (
                    externalId === '' ||
                    publishedAt === null ||
                    historyText(post.subreddit).toLowerCase() !== subreddit ||
                    historyText(post.removed_by_category) !== ''
                )
                    return []
                const link = post.is_self === true ? null : historyUrl(post.url)
                const permalink = historyText(post.permalink)
                const picture =
                    link !== null && /\.(?:jpe?g|png|webp)(?:\?|$)/i.test(link) ? link : null
                return [
                    historyMessage({
                        externalId,
                        externalUrl:
                            permalink === ''
                                ? null
                                : new URL(permalink, 'https://www.reddit.com').href,
                        title: historyText(post.title),
                        text: historyText(post.selftext),
                        publishedAt,
                        repost: historyText(post.crosspost_parent) !== '',
                        visibility:
                            post.subreddit_type === undefined || post.subreddit_type === 'public'
                                ? 'public'
                                : 'restricted',
                        pictures: picture === null ? [] : [{ url: picture, description: null }],
                        options: {
                            ...(link === null ? {} : { url: link }),
                            ...(post.over_18 === true ? { nsfw: true } : {}),
                            ...(post.spoiler === true ? { spoiler: true } : {}),
                        },
                    }),
                ]
            }),
            cursor: after === '' ? null : after,
            read: posts.length,
        }
    },
}
