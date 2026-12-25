import type { PastMessage } from '@postdot/core'
import { createGhostAdminToken, normalizeGhostSiteUrl } from '@postdot/ghost'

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

/** https://docs.ghost.org/admin-api/posts/overview: posts sent only by e-mail have no page. */
export const ghostHistory: HistoryReader = {
    id: 'ghost',
    pageSize: 25,
    provenance: 'ghost.admin.posts',
    async read(input) {
        const key = await historyToken(input)
        const site = input.connection.endpointUrl ?? input.connection.externalAccountId
        if (key === null) return historyReconnect
        let token: string
        let url: URL
        try {
            token = await createGhostAdminToken(key, input.now())
            url = new URL('/ghost/api/admin/posts/', normalizeGhostSiteUrl(site))
        } catch {
            return historyReconnect
        }
        for (const [name, value] of Object.entries({
            filter: 'status:published',
            formats: 'html',
            include: 'tags',
            order: 'published_at desc',
            limit: String(input.limit),
            page: input.cursor ?? '1',
        }))
            url.searchParams.set(name, value)
        const answer = await historyJson(input, url, {
            headers: { authorization: `Ghost ${token}` },
        })
        if (answer.kind !== 'json') return answer
        const body = historyRecord(answer.body)
        if (body === null || !Array.isArray(body.posts)) return historyInvalid
        const posts = historyList(body.posts)
        const messages: PastMessage[] = []
        for (const post of posts) {
            const externalId = historyText(post.id)
            const publishedAt = historyDate(post.published_at)
            if (externalId === '' || publishedAt === null) continue
            const html = historyText(post.html)
            const cover = historyUrl(post.feature_image)
            const excerpt = historyText(post.custom_excerpt)
            const tags = historyList(post.tags).map(tag => historyText(tag.name))
            messages.push(
                historyMessage({
                    externalId,
                    externalUrl: historyUrl(post.url),
                    title: historyText(post.title),
                    text: html,
                    plain: await historyPlainText(html),
                    publishedAt,
                    // Read by members or by those who pay.
                    visibility: post.visibility === 'public' ? 'public' : 'restricted',
                    pictures:
                        cover === null
                            ? []
                            : [{ url: cover, description: historyText(post.feature_image_alt) }],
                    options: {
                        status: 'published',
                        ...(excerpt === '' ? {} : { custom_excerpt: excerpt }),
                        ...(tags.length === 0 ? {} : { tags }),
                    },
                })
            )
        }
        const next = historyRecord(historyRecord(body.meta)?.pagination)?.next
        return {
            kind: 'page',
            messages,
            cursor: typeof next === 'number' ? String(next) : null,
            read: posts.length,
        }
    },
}
