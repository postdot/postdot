import type { ReadPost } from '@postdot/db'

import {
    count,
    cut,
    isRecord,
    list,
    readHtml,
    text,
    time,
    type PublicAccount,
    type PublicAccountReader,
    type ReadJson,
} from '../public-account-contract'

const handle = /^@?([\w.-]+)@([\w.-]+\.[a-z]{2,})$/i
const profileAddress = /^https?:\/\/([^/]+)\/@([\w.-]+)\/?$/i

async function read(
    host: string,
    user: string,
    json: ReadJson,
    signal?: AbortSignal
): Promise<PublicAccount | null> {
    const api = `https://${host}/api/v1/accounts`
    const account = await json(`${api}/lookup?acct=${encodeURIComponent(user)}`, signal)
    if (!isRecord(account) || text(account.id) === '') return null
    const id = encodeURIComponent(text(account.id))
    const posts: ReadPost[] = []
    let before = ''
    for (let page = 0; page < 3; page += 1) {
        const statuses = list(
            await json(
                `${api}/${id}/statuses?limit=40&exclude_replies=true&exclude_reblogs=true${before}`,
                signal
            )
        )
        for (const status of statuses) {
            const media = list(status.media_attachments)
            posts.push({
                text: cut(readHtml(text(status.content)).text),
                url: text(status.url) || null,
                at: time(status.created_at),
                likes: count(status.favourites_count),
                kind: media.some(item => ['video', 'gifv'].includes(text(item.type)))
                    ? 'video'
                    : media.length > 0
                      ? 'image'
                      : isRecord(status.card)
                        ? 'link'
                        : 'text',
            })
        }
        const last = statuses.at(-1)
        if (last === undefined || statuses.length < 40) break
        before = `&max_id=${encodeURIComponent(text(last.id))}`
    }
    const url = text(account.url) || `https://${host}/@${user}`
    const about = [text(account.note), ...list(account.fields).map(field => text(field.value))]
    return {
        name: text(account.display_name) || user,
        url,
        posts,
        elsewhere: [
            ...new Set(
                about.flatMap(html => readHtml(html).tags.flatMap(tag => tag.attribs?.href ?? []))
            ),
        ]
            .filter(link => link.startsWith('https://') && !link.startsWith(`https://${host}/`))
            .slice(0, 8),
    }
}

export const mastodonPublicAccount: PublicAccountReader = {
    name: 'Mastodon',
    owns: address => handle.test(address.trim()),
    async read(address, json, signal) {
        const named = handle.exec(address.trim())
        if (named !== null) return read(named[2]!, named[1]!, json, signal)
        const profile = profileAddress.exec(address.trim())
        return profile === null ? null : read(profile[1]!, profile[2]!, json, signal)
    },
}
