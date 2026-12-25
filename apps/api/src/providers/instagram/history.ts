import type { PastPicture } from '@postdot/core'
import {
    INSTAGRAM_ANALYTICS_MEDIA_PROVENANCE,
    INSTAGRAM_GRAPH_ORIGIN,
    INSTAGRAM_GRAPH_VERSION,
} from '@postdot/instagram'

import {
    historyCounts,
    historyDate,
    historyList,
    historyMessage,
    historyReconnect,
    historyRecord,
    historyText,
    historyUrl,
    type HistoryReader,
} from '../history-contract'
import { readGraphPage } from '../history-graph'
import { parseInstagramProviderSession } from './session'

const pictureOf = (item: Record<string, unknown>): PastPicture[] => {
    const url = historyUrl(item.media_type === 'VIDEO' ? item.thumbnail_url : item.media_url)
    const alt = historyText(item.alt_text).trim()
    return url === null ? [] : [{ url, description: alt === '' ? null : alt }]
}

/**
 * https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
 * Stories are not in it, and are gone after a day anyway.
 */
export const instagramHistory: HistoryReader = {
    id: 'instagram',
    pageSize: 50,
    provenance: INSTAGRAM_ANALYTICS_MEDIA_PROVENANCE,
    async read(input) {
        const { connection, projectId, publisher } = input
        const secrets = await publisher.credentialStore.resolvePublisherCredentialSecrets(
            projectId,
            connection.credentialId
        )
        if (secrets === null) return historyReconnect
        const origin =
            parseInstagramProviderSession(secrets.providerSession)?.graphOrigin ??
            INSTAGRAM_GRAPH_ORIGIN
        const page = await readGraphPage(
            input,
            `${origin}/${INSTAGRAM_GRAPH_VERSION}/${connection.externalAccountId}/media`,
            secrets.accessToken,
            'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,alt_text,like_count,comments_count,children{media_type,media_url,thumbnail_url,alt_text}'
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
                        text: historyText(item.caption),
                        publishedAt,
                        pictures: (children.length === 0 ? [item] : children).flatMap(pictureOf),
                        video: item.media_type === 'VIDEO',
                        metrics: historyCounts({
                            likes: item.like_count,
                            comments: item.comments_count,
                        }),
                    }),
                ]
            }),
            cursor: page.cursor,
            read: page.items.length,
        }
    },
}
