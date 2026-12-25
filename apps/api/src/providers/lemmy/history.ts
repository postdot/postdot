import { normalizeLemmySiteUrl } from '@postdot/lemmy'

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

/** Older servers write the hour of UTC without saying so. */
const utc = (value: unknown) => {
    const text = historyText(value)
    return historyDate(/(?:Z|[+-]\d\d:?\d\d)$/.test(text) ? text : `${text}Z`)
}

/**
 * `GET /api/v3/user` (GetPersonDetails in lemmy-js-client 0.19). The channel is one community, so
 * only what the account wrote there comes.
 */
export const lemmyHistory: HistoryReader = {
    id: 'lemmy',
    pageSize: 50,
    provenance: 'lemmy.api.person',
    async read(input) {
        const { connection } = input
        const token = await historyToken(input)
        const community = connection.destination?.id
        if (token === null || connection.endpointUrl === null || community === undefined)
            return historyReconnect
        const siteUrl = normalizeLemmySiteUrl(connection.endpointUrl)
        const page = Number(input.cursor ?? '1')
        const url = new URL(`${siteUrl}/api/v3/user`)
        for (const [name, value] of Object.entries({
            person_id: connection.externalAccountId,
            community_id: community,
            sort: 'New',
            limit: String(input.limit),
            page: String(page),
        }))
            url.searchParams.set(name, value)
        const answer = await historyJson(input, url, {
            headers: { authorization: `Bearer ${token}` },
        })
        if (answer.kind !== 'json') return answer
        const body = historyRecord(answer.body)
        if (body === null || !Array.isArray(body.posts)) return historyInvalid
        const views = historyList(body.posts)
        return {
            kind: 'page',
            messages: views.flatMap(view => {
                const post = historyRecord(view.post)
                const place = historyRecord(view.community)
                const publishedAt = utc(post?.published)
                if (
                    post === null ||
                    typeof post.id !== 'number' ||
                    publishedAt === null ||
                    String(post.community_id) !== community ||
                    post.deleted === true ||
                    post.removed === true
                )
                    return []
                const link = historyUrl(post.url)
                const body = historyText(post.body)
                const picture = historyUrl(post.thumbnail_url)
                return [
                    historyMessage({
                        externalId: String(post.id),
                        externalUrl: `${siteUrl}/post/${post.id}`,
                        title: historyText(post.name),
                        text:
                            link === null || body.includes(link)
                                ? body
                                : `${body}\n\n${link}`.trim(),
                        publishedAt,
                        visibility:
                            place?.visibility === undefined || place.visibility === 'Public'
                                ? 'public'
                                : 'restricted',
                        pictures: picture === null ? [] : [{ url: picture, description: null }],
                    }),
                ]
            }),
            // Comments share the page with posts, so an empty list of posts ends it.
            cursor: views.length < input.limit ? null : String(page + 1),
            read: views.length,
        }
    },
}
