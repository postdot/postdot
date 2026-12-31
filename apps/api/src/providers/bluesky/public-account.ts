import type { ReadPost } from '@postdot/db'

import {
    addresses,
    count,
    cut,
    isRecord,
    list,
    publicPostsMax,
    text,
    time,
    type FoundAccount,
    type Json,
    type PublicAccount,
    type PublicAccountReader,
    type ReadJson,
} from '../public-account-contract'

const api = 'https://public.api.bsky.app/xrpc/'
const profileAddress = /^https?:\/\/bsky\.app\/profile\/([^/?#]+)/i
/** A handle is a domain: the address of a site may be the very name of its account. */
const bareAddress = (address: string) =>
    address
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/^www\./i, '')
        .replace(/^@/, '')
        .replace(/\/$/, '')

async function read(
    address: string,
    json: ReadJson,
    signal?: AbortSignal
): Promise<PublicAccount | null> {
    const actor = profileAddress.exec(address)?.[1] ?? bareAddress(address)
    const name = encodeURIComponent(decodeURIComponent(actor))
    const profile = await json(`${api}app.bsky.actor.getProfile?actor=${name}`, signal)
    if (!isRecord(profile) || text(profile.did) === '') return null
    const did = text(profile.did)
    const handle = text(profile.handle)
    const url = `https://bsky.app/profile/${handle}`
    const posts: ReadPost[] = []
    let cursor = ''
    for (let page = 0; page < publicPostsMax / 100; page += 1) {
        const feed = await json(
            `${api}app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(did)}&limit=100&filter=posts_no_replies${cursor}`,
            signal
        )
        if (!isRecord(feed)) break
        for (const item of list(feed.feed)) {
            const post = item.post
            // What they passed on is somebody else's.
            if (item.reason !== undefined || !isRecord(post) || !isRecord(post.record)) continue
            if (!isRecord(post.author) || post.author.did !== did) continue
            const written = cut(text(post.record.text))
            posts.push({
                text: written,
                url: `${url}/post/${text(post.uri).split('/').at(-1)}`,
                at: time(post.record.createdAt),
                likes: count(post.likeCount),
                kind: blueskyKind(post.embed),
            })
        }
        if (text(feed.cursor) === '') break
        cursor = `&cursor=${encodeURIComponent(text(feed.cursor))}`
    }
    return {
        name: text(profile.displayName) || handle,
        url,
        posts,
        elsewhere: addresses(text(profile.description)).slice(0, 8),
    }
}

function blueskyKind(embed: unknown): ReadPost['kind'] {
    const type = isRecord(embed) ? text(embed.$type) : ''
    if (type.includes('recordWithMedia')) return blueskyKind((embed as Json).media)
    if (type.includes('video')) return 'video'
    if (type.includes('images') || type.includes('gallery')) return 'image'
    if (type.includes('external')) return 'link'
    return type.includes('record') ? 'quote' : 'text'
}

/** Accounts that carry a name, the most followed first: somebody has to say which one. */
async function search(
    name: string,
    json: ReadJson,
    signal?: AbortSignal
): Promise<readonly FoundAccount[]> {
    const found = await json(
        `${api}app.bsky.actor.searchActors?q=${encodeURIComponent(name)}&limit=10`,
        signal
    )
    const actors = list(isRecord(found) ? found.actors : []).map(actor => text(actor.did))
    if (actors.length === 0) return []
    const profiles = await json(
        `${api}app.bsky.actor.getProfiles?${actors.map(did => `actors=${encodeURIComponent(did)}`).join('&')}`,
        signal
    )
    return list(isRecord(profiles) ? profiles.profiles : [])
        .map(profile => ({
            address: `https://bsky.app/profile/${text(profile.handle)}`,
            name: text(profile.displayName) || text(profile.handle),
            about: text(profile.description).replace(/\s+/g, ' ').slice(0, 160),
            followers: count(profile.followersCount) ?? 0,
        }))
        .sort((a, b) => b.followers - a.followers)
        .slice(0, 5)
}

export const blueskyPublicAccount: PublicAccountReader = {
    name: 'Bluesky',
    owns: address => profileAddress.test(address.trim()),
    // Anything else than a domain is not one of its handles.
    read: async (address, json, signal) =>
        profileAddress.test(address.trim()) || /^[\w-]+(?:\.[\w-]+)+$/.test(bareAddress(address))
            ? read(address.trim(), json, signal)
            : null,
    search,
}
