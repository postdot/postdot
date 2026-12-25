import type { PastPicture } from '@postdot/core'
import { FACEBOOK_GRAPH_VERSION } from '@postdot/facebook'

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

const pictureOf = (attachment: Record<string, unknown>): PastPicture[] => {
    const url = historyUrl(historyRecord(historyRecord(attachment.media)?.image)?.src)
    const alt = historyText(attachment.description).trim()
    return url === null ? [] : [{ url, description: alt === '' ? null : alt }]
}

/**
 * The posts a Page published itself, not what others wrote on it:
 * https://developers.facebook.com/docs/graph-api/reference/page/feed/ and /reference/post/
 */
export const facebookHistory: HistoryReader = {
    id: 'facebook',
    pageSize: 50,
    provenance: 'facebook.graph.published_posts',
    async read(input) {
        const token = await historyToken(input)
        if (token === null) return historyReconnect
        const page = await readGraphPage(
            input,
            `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/${input.connection.externalAccountId}/published_posts`,
            token,
            'id,message,created_time,permalink_url,status_type,privacy,parent_id,attachments{media_type,media,unshimmed_url,description,subattachments{media_type,media,description}}'
        )
        if (page.kind !== 'items') return page
        return {
            kind: 'page',
            messages: page.items.flatMap(item => {
                const externalId = historyText(item.id)
                const publishedAt = historyDate(item.created_time)
                if (externalId === '' || publishedAt === null) return []
                const attachment = historyList(historyRecord(item.attachments)?.data)[0]
                const parts = historyList(historyRecord(attachment?.subattachments)?.data)
                const type = historyText(attachment?.media_type)
                const text = historyText(item.message)
                const shared = historyText(item.parent_id) !== ''
                const audience = historyText(historyRecord(item.privacy)?.value)
                const link = type === 'link' ? historyUrl(attachment?.unshimmed_url) : null
                return [
                    historyMessage({
                        externalId,
                        externalUrl: historyUrl(item.permalink_url),
                        text,
                        publishedAt,
                        // Empty means everybody, as the reference says of a Page.
                        visibility:
                            audience === '' || audience === 'EVERYONE' ? 'public' : 'restricted',
                        repost: shared && text.trim() === '',
                        quote: shared,
                        // The picture of a link belongs to the page it leads to.
                        pictures:
                            attachment === undefined || link !== null || shared
                                ? []
                                : (parts.length === 0 ? [attachment] : parts).flatMap(pictureOf),
                        video: type === 'video',
                        options: link === null ? {} : { link },
                    }),
                ]
            }),
            cursor: page.cursor,
            read: page.items.length,
        }
    },
}
