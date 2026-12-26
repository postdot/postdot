import type { PastMessage, PastPicture } from '@postdot/core'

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
    historyToken,
    historyUrl,
    type HistoryReader,
    type HistoryRequest,
} from './history-contract'
import { historyPlainText } from './history-html'

/** Networks that answer as Mastodon does: a status, its account, and what it carries. */
export async function readStatus(
    status: Record<string, unknown>,
    accountId: string,
    more: (status: Record<string, unknown>) => Partial<PastMessage> = () => ({})
): Promise<PastMessage | null> {
    const externalId = historyText(status.id)
    const publishedAt = historyDate(status.created_at)
    if (externalId === '' || publishedAt === null) return null
    const visibility = historyText(status.visibility)
    const parent = historyText(status.in_reply_to_id)
    const media = historyList(status.media_attachments)
    const warning = historyText(status.spoiler_text).trim()
    return historyMessage({
        externalId,
        externalUrl: historyUrl(status.url),
        // A server repeats the address of a quoted post for those that cannot draw it.
        text: await historyPlainText(historyText(status.content), '.quote-inline'),
        publishedAt,
        visibility:
            visibility === 'direct' ? 'direct' : visibility === 'public' ? 'public' : 'restricted',
        repost: historyRecord(status.reblog) !== null,
        quote: historyRecord(status.quote) !== null,
        replyTo:
            parent === ''
                ? null
                : { externalId: parent, own: String(status.in_reply_to_account_id) === accountId },
        pictures: media.flatMap(readAttachment),
        video: media.some(item => item.type === 'video' || item.type === 'gifv'),
        options: {
            ...(visibility === '' ? {} : { visibility }),
            ...(typeof status.sensitive === 'boolean' ? { sensitive: status.sensitive } : {}),
            ...(warning === '' ? {} : { spoilerText: warning }),
        },
        ...more(status),
    })
}

function readAttachment(item: Record<string, unknown>): PastPicture[] {
    // Of a video, only the cover.
    const url = historyUrl(item.type === 'image' ? item.url : item.preview_url)
    const description = historyText(item.description).trim()
    return url === null || item.type === 'audio' || item.type === 'unknown'
        ? []
        : [{ url, description: description === '' ? null : description }]
}

/** The statuses of the account itself, private ones included when the authorization covers them. */
export function statusesReader(network: {
    readonly id: string
    readonly provenance: string
    readonly normalizeOrigin: (value: string) => string
    readonly readsPrivate: (scopes: readonly string[]) => boolean
    readonly more?: (status: Record<string, unknown>, origin: string) => Partial<PastMessage>
}): HistoryReader {
    return {
        id: network.id,
        pageSize: 40,
        provenance: network.provenance,
        async read(input: HistoryRequest) {
            const { connection, cursor, limit } = input
            const token = await historyToken(input)
            if (token === null || connection.endpointUrl === null) return historyReconnect
            const origin = network.normalizeOrigin(new URL(connection.endpointUrl).origin)
            const account = connection.externalAccountId
            const url = new URL(`${origin}/api/v1/accounts/${encodeURIComponent(account)}/statuses`)
            url.searchParams.set('limit', String(limit))
            url.searchParams.set('exclude_reblogs', 'true')
            if (cursor !== null) url.searchParams.set('max_id', cursor)
            const answer = await historyJson(input, url, {
                headers: network.readsPrivate(connection.scopes)
                    ? { authorization: `Bearer ${token}` }
                    : {},
            })
            if (answer.kind !== 'json') return answer
            if (!Array.isArray(answer.body)) return historyInvalid
            const statuses = historyList(answer.body)
            const messages: PastMessage[] = []
            for (const status of statuses) {
                const message = await readStatus(
                    status,
                    account,
                    item => network.more?.(item, origin) ?? {}
                )
                if (message !== null) messages.push(message)
            }
            const last = historyText(statuses.at(-1)?.id)
            // Reposts are taken out after the page is cut, so a short page is not the last one.
            return {
                kind: 'page',
                messages,
                cursor: last === '' || last === cursor ? null : last,
                read: statuses.length,
            }
        },
    }
}

export const statusCounts = (status: Record<string, unknown>) =>
    historyCounts({
        favourites_count: status.favourites_count,
        reblogs_count: status.reblogs_count,
        replies_count: status.replies_count,
    })
