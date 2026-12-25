import type { PastPicture } from '@postdot/core'
import { THREADS_API_BASE_URL } from '@postdot/threads'

import {
    historyDate,
    historyList,
    historyMessage,
    historyReconnect,
    historyRecord,
    historyText,
    historyToken,
    historyUrl,
    type HistoryReader,
} from '../history-contract'
import { readGraphPage } from '../history-graph'

const pictureOf = (item: Record<string, unknown>): PastPicture[] => {
    const url = historyUrl(
        item.media_type === 'VIDEO'
            ? item.thumbnail_url
            : item.media_type === 'IMAGE'
              ? item.media_url
              : null
    )
    const alt = historyText(item.alt_text).trim()
    return url === null ? [] : [{ url, description: alt === '' ? null : alt }]
}

/**
 * https://developers.facebook.com/docs/threads/threads-media. The replies of an author to
 * themselves are read with another permission, so a thread comes with its first message only.
 */
export const threadsHistory: HistoryReader = {
    id: 'threads',
    pageSize: 50,
    provenance: 'threads.graph.media',
    async read(input) {
        const token = await historyToken(input)
        if (token === null) return historyReconnect
        const page = await readGraphPage(
            input,
            `${input.connection.endpointUrl ?? THREADS_API_BASE_URL}/${input.connection.externalAccountId}/threads`,
            token,
            'id,media_type,media_url,thumbnail_url,permalink,text,timestamp,alt_text,is_quote_post,children{media_type,media_url,thumbnail_url,alt_text}'
        )
        if (page.kind !== 'items') return page
        return {
            kind: 'page',
            messages: page.items.flatMap(item => {
                const externalId = historyText(item.id)
                const publishedAt = historyDate(item.timestamp)
                if (externalId === '' || publishedAt === null) return []
                const children = historyList(historyRecord(item.children)?.data)
                return [
                    historyMessage({
                        externalId,
                        externalUrl: historyUrl(item.permalink),
                        text: historyText(item.text),
                        publishedAt,
                        repost: item.media_type === 'REPOST_FACADE',
                        quote: item.is_quote_post === true,
                        pictures: (children.length === 0 ? [item] : children).flatMap(pictureOf),
                        video: item.media_type === 'VIDEO',
                    }),
                ]
            }),
            cursor: page.cursor,
            read: page.items.length,
        }
    },
}
