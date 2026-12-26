import type { PastMessage } from '@postdot/core'
import { normalizeMisskeySiteUrl } from '@postdot/misskey'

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

function readNote(
    note: Record<string, unknown>,
    accountId: string,
    siteUrl: string
): PastMessage | null {
    const externalId = historyText(note.id)
    const publishedAt = historyDate(note.createdAt)
    if (externalId === '' || publishedAt === null) return null
    const visibility = historyText(note.visibility)
    const parent = historyText(note.replyId)
    const files = historyList(note.files)
    const warning = historyText(note.cw).trim()
    const text = historyText(note.text)
    const shared = historyText(note.renoteId) !== ''
    const poll = historyRecord(note.poll)
    return historyMessage({
        externalId,
        externalUrl: `${siteUrl}/notes/${encodeURIComponent(externalId)}`,
        text,
        publishedAt,
        visibility:
            visibility === 'specified'
                ? 'direct'
                : visibility === 'public'
                  ? 'public'
                  : 'restricted',
        // A renote that adds nothing is a repost; one with words or pictures is a quote.
        repost: shared && text.trim() === '' && files.length === 0 && poll === null,
        quote: shared,
        replyTo:
            parent === ''
                ? null
                : { externalId: parent, own: historyRecord(note.reply)?.userId === accountId },
        pictures: files.flatMap(file => {
            const type = historyText(file.type)
            const url = historyUrl(type.startsWith('image/') ? file.url : file.thumbnailUrl)
            const description = historyText(file.comment).trim()
            return url === null || !/^(?:image|video)\//.test(type)
                ? []
                : [{ url, description: description === '' ? null : description }]
        }),
        video: files.some(file => historyText(file.type).startsWith('video/')),
        options: {
            ...(visibility === '' ? {} : { visibility }),
            ...(warning === '' ? {} : { cw: warning }),
            ...(note.localOnly === true ? { localOnly: true } : {}),
        },
    })
}

/** `users/notes`, as misskey-dev/misskey defines it in endpoints/users/notes.ts. */
export const misskeyHistory: HistoryReader = {
    id: 'misskey',
    pageSize: 100,
    provenance: 'misskey.api.notes',
    async read(input) {
        const { connection, cursor, limit } = input
        const token = await historyToken(input)
        if (token === null || connection.endpointUrl === null) return historyReconnect
        const siteUrl = normalizeMisskeySiteUrl(connection.endpointUrl)
        const answer = await historyJson(input, `${siteUrl}/api/users/notes`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                i: token,
                userId: connection.externalAccountId,
                limit,
                withReplies: true,
                withRenotes: false,
                ...(cursor === null ? {} : { untilId: cursor }),
            }),
        })
        if (answer.kind !== 'json') return answer
        if (!Array.isArray(answer.body)) return historyInvalid
        const notes = historyList(answer.body)
        const last = historyText(notes.at(-1)?.id)
        return {
            kind: 'page',
            messages: notes.flatMap(note => {
                const read = readNote(note, connection.externalAccountId, siteUrl)
                return read === null ? [] : [read]
            }),
            cursor: last === '' || last === cursor ? null : last,
            read: notes.length,
        }
    },
}
