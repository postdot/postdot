import { DEVTO_API_ACCEPT, DEVTO_API_BASE_URL } from '@postdot/devto'

import {
    historyCounts,
    historyDate,
    historyInvalid,
    historyJson,
    historyList,
    historyMessage,
    historyReconnect,
    historyText,
    historyToken,
    historyUrl,
    type HistoryReader,
} from '../history-contract'

/** https://developers.forem.com/api/v1#tag/articles/operation/getUserPublishedArticles */
export const devtoHistory: HistoryReader = {
    id: 'devto',
    pageSize: 50,
    provenance: 'forem.api.articles',
    async read(input) {
        const token = await historyToken(input)
        if (token === null) return historyReconnect
        const page = Number(input.cursor ?? '1')
        const url = new URL('/api/articles/me/published', DEVTO_API_BASE_URL)
        url.searchParams.set('per_page', String(input.limit))
        url.searchParams.set('page', String(page))
        const answer = await historyJson(input, url, {
            headers: { accept: DEVTO_API_ACCEPT, 'api-key': token },
        })
        if (answer.kind !== 'json') return answer
        if (!Array.isArray(answer.body)) return historyInvalid
        const articles = historyList(answer.body)
        return {
            kind: 'page',
            messages: articles.flatMap(article => {
                const publishedAt = historyDate(article.published_at ?? article.published_timestamp)
                const id = article.id
                if (typeof id !== 'number' || publishedAt === null) return []
                const cover = historyUrl(article.cover_image)
                const description = historyText(article.description)
                return [
                    historyMessage({
                        externalId: String(id),
                        externalUrl: historyUrl(article.url),
                        title: historyText(article.title),
                        text: historyText(article.body_markdown) || description,
                        publishedAt,
                        pictures: cover === null ? [] : [{ url: cover, description: null }],
                        options: {
                            published: true,
                            ...(description === '' ? {} : { description }),
                            ...(Array.isArray(article.tag_list) ? { tags: article.tag_list } : {}),
                        },
                        metrics: historyCounts({
                            comments: article.comments_count,
                            reactions: article.public_reactions_count,
                            page_views: article.page_views_count,
                        }),
                    }),
                ]
            }),
            cursor: articles.length < input.limit ? null : String(page + 1),
            read: articles.length,
        }
    },
}
