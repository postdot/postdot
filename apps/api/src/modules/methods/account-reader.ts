import { readSourceAddress, unsupportedSocialSource, type ReadingNetwork } from '@postdot/core'
import type { ReadPost } from '@postdot/db'
import { parseDocument } from 'htmlparser2'

import { looksLikeFeed, parseFeed } from '../feeds/feed-parse'
import { decodeHttpText, SourceHttpError, type SourceHttpClient } from '../sources/source-http'

/**
 * Reads what an account publishes where anybody may read it: Bluesky, Mastodon, the feed of a site
 * and the releases of a repository. Nothing is signed in, and nothing is guessed.
 */

export interface ReadAccount {
    readonly name: string
    readonly network: ReadingNetwork
    readonly url: string
    readonly posts: readonly ReadPost[]
    /** Where they say they are, to look for them elsewhere. */
    readonly elsewhere: readonly string[]
}
export type AccountRead =
    | { readonly kind: 'read'; readonly account: ReadAccount }
    /** Only a name: these are the accounts that carry it. */
    | { readonly kind: 'which'; readonly found: readonly FoundAccount[] }
    | { readonly kind: 'nothing'; readonly why: string; readonly elsewhere: readonly string[] }

export interface FoundAccount {
    readonly address: string
    readonly name: string
    readonly about: string
    readonly followers: number
}

const postsMax = 300
const textMax = 700
const bluesky = 'https://public.api.bsky.app/xrpc/'
const feedPaths = ['/feed', '/rss.xml', '/feed.xml', '/atom.xml', '/index.xml']
const closedHosts = new Map([
    ['youtube.com', 'YouTube'],
    ['threads.net', 'Threads'],
    ['threads.com', 'Threads'],
    ['pinterest.com', 'Pinterest'],
])

type Json = Record<string, unknown>
const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
const list = (value: unknown) => (Array.isArray(value) ? value.filter(isRecord) : [])
const text = (value: unknown) => (typeof value === 'string' ? value : '')
const count = (value: unknown) => (typeof value === 'number' ? value : null)
const cut = (value: string) => value.trim().slice(0, textMax)
const time = (value: unknown) => {
    const at = Date.parse(text(value))
    return Number.isNaN(at) ? null : at
}

interface HtmlNode {
    readonly type: string
    readonly name?: string
    readonly data?: string
    readonly attribs?: Readonly<Record<string, string>>
    readonly children?: readonly HtmlNode[]
}
/** The text of a page, and every tag it holds, without recursion. */
function readHtml(html: string): { readonly text: string; readonly tags: readonly HtmlNode[] } {
    const waiting = [...(parseDocument(html).children as unknown as HtmlNode[])].reverse()
    const tags: HtmlNode[] = []
    let words = ''
    while (waiting.length > 0) {
        const node = waiting.pop()!
        if (node.type === 'text') words += node.data ?? ''
        if (node.name !== undefined) tags.push(node)
        if (node.name === 'p' || node.name === 'br') words += '\n'
        if (node.type === 'script' || node.type === 'style') continue
        waiting.push(...[...(node.children ?? [])].reverse())
    }
    return { text: words.trim(), tags }
}

const addresses = (value: string) =>
    [...value.matchAll(/https?:\/\/[^\s<>"')\]]+/g)].map(match => match[0].replace(/[.,;:]+$/, ''))

/** The other places a page or a profile points at, once each. */
const places = (links: readonly string[], own: string) =>
    [...new Set(links)]
        .filter(link => {
            const url = URL.parse(link)
            return (
                url !== null &&
                link !== own &&
                (closedNetwork(url.hostname) !== null ||
                    url.hostname === 'bsky.app' ||
                    /^\/@[^/]+\/?$/.test(url.pathname))
            )
        })
        .slice(0, 8)

const bareHost = (host: string) => host.replace(/^www\./, '').toLowerCase()

export const closedNetwork = (host: string): string | null => {
    const bare = bareHost(host)
    return bare === 'bsky.app' ? null : (closedHosts.get(bare) ?? unsupportedSocialSource(bare))
}

export function createAccountReader({ request }: Pick<SourceHttpClient, 'request'>) {
    async function get(address: string, accept?: string, signal?: AbortSignal) {
        const response = await request(address, {
            ...(accept === undefined ? {} : { accept }),
            ...(signal === undefined ? {} : { signal }),
        })
        return {
            ok: response.status === 200,
            url: response.url,
            type: response.headers['content-type'] ?? '',
            body: decodeHttpText(response.body, response.headers['content-type']),
        }
    }
    async function json(address: string, signal?: AbortSignal): Promise<unknown> {
        const { ok, body } = await get(address, 'application/json', signal)
        if (!ok) return null
        try {
            return JSON.parse(body) as unknown
        } catch {
            return null
        }
    }

    // ---------------------------------------------------------------- Bluesky

    async function blueskyAccount(
        actor: string,
        signal?: AbortSignal
    ): Promise<AccountRead | null> {
        const name = encodeURIComponent(actor.replace(/^@/, ''))
        const profile = await json(`${bluesky}app.bsky.actor.getProfile?actor=${name}`, signal)
        if (!isRecord(profile) || text(profile.did) === '') return null
        const did = text(profile.did)
        const handle = text(profile.handle)
        const url = `https://bsky.app/profile/${handle}`
        const posts: ReadPost[] = []
        let cursor = ''
        for (let page = 0; page < postsMax / 100; page += 1) {
            const feed = await json(
                `${bluesky}app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(did)}&limit=100&filter=posts_no_replies${cursor}`,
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
            kind: 'read',
            account: {
                name: text(profile.displayName) || handle,
                network: 'bluesky',
                url,
                posts,
                elsewhere: addresses(text(profile.description)).slice(0, 8),
            },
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
    async function search(name: string, signal?: AbortSignal): Promise<readonly FoundAccount[]> {
        const found = await json(
            `${bluesky}app.bsky.actor.searchActors?q=${encodeURIComponent(name)}&limit=10`,
            signal
        )
        const actors = list(isRecord(found) ? found.actors : []).map(actor => text(actor.did))
        if (actors.length === 0) return []
        const profiles = await json(
            `${bluesky}app.bsky.actor.getProfiles?${actors.map(did => `actors=${encodeURIComponent(did)}`).join('&')}`,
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

    // ---------------------------------------------------------------- Mastodon

    async function mastodonAccount(
        host: string,
        user: string,
        signal?: AbortSignal
    ): Promise<AccountRead | null> {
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
            kind: 'read',
            account: {
                name: text(account.display_name) || user,
                network: 'mastodon',
                url,
                posts,
                elsewhere: [
                    ...new Set(
                        about.flatMap(html =>
                            readHtml(html).tags.flatMap(tag => tag.attribs?.href ?? [])
                        )
                    ),
                ]
                    .filter(
                        link => link.startsWith('https://') && !link.startsWith(`https://${host}/`)
                    )
                    .slice(0, 8),
            },
        }
    }

    // ---------------------------------------------------------------- sites and repositories

    function feedAccount(
        document: string,
        about: Pick<ReadAccount, 'network' | 'url'> & { readonly name?: string },
        elsewhere: readonly string[]
    ): AccountRead {
        const feed = parseFeed(document)
        return {
            kind: 'read',
            account: {
                name: about.name ?? (feed.title || new URL(about.url).hostname),
                network: about.network,
                url: about.url,
                posts: feed.items.slice(0, postsMax).map(item => ({
                    text: cut([item.title, item.summary ?? ''].filter(Boolean).join('\n')),
                    url: item.link || null,
                    at: item.publishedAt,
                    likes: null,
                    kind: 'text' as const,
                })),
                elsewhere,
            },
        }
    }

    async function siteAccount(address: string, signal?: AbortSignal): Promise<AccountRead> {
        const page = await get(address, undefined, signal)
        if (page.ok && looksLikeFeed(page.type, page.body))
            return feedAccount(page.body, { network: 'site', url: page.url }, [])
        const tags = page.ok ? readHtml(page.body).tags : []
        const absolute = (href: string | undefined) => URL.parse(href ?? '', page.url)?.href ?? ''
        const elsewhere = places(
            tags.filter(tag => tag.name === 'a').map(tag => absolute(tag.attribs?.href)),
            page.url
        )
        const named = tags
            .filter(
                tag =>
                    tag.name === 'link' &&
                    /application\/(?:rss|atom)\+xml/.test(tag.attribs?.type ?? '')
            )
            .map(tag => absolute(tag.attribs?.href))
        const guesses = feedPaths.map(path => new URL(path, page.url).href)
        for (const candidate of [...named.slice(0, 2), ...guesses].filter(Boolean)) {
            const feed = await get(
                candidate,
                'application/rss+xml, application/atom+xml',
                signal
            ).catch(() => null)
            if (feed?.ok && looksLikeFeed(feed.type, feed.body))
                try {
                    return feedAccount(feed.body, { network: 'site', url: page.url }, elsewhere)
                } catch {
                    // Another address may hold a feed that can be read.
                }
        }
        return {
            kind: 'nothing',
            why: 'This site has no feed of what it publishes.',
            elsewhere,
        }
    }

    const cannot = (network: string): AccountRead => ({
        kind: 'nothing',
        why: `Postdot cannot read ${network} in public.`,
        elsewhere: [],
    })

    async function route(wanted: string, signal?: AbortSignal): Promise<AccountRead> {
        const address = wanted.trim()
        const fediverse = /^@?([\w.-]+)@([\w.-]+\.[a-z]{2,})$/i.exec(address)
        if (fediverse !== null) {
            const found = await mastodonAccount(fediverse[2]!, fediverse[1]!, signal)
            return found ?? { kind: 'nothing', why: 'No account answers there.', elsewhere: [] }
        }
        const bare = address.replace(/^@/, '')
        // A name, or a handle that may be a site too.
        if (!/^https?:\/\//i.test(address) && !address.includes('/')) {
            if (/^[\w-]+(?:\.[\w-]+)+$/.test(bare)) {
                const found =
                    closedNetwork(bare) === null ? await blueskyAccount(bare, signal) : null
                if (found !== null) return found
            } else return { kind: 'which', found: await search(bare, signal) }
        }
        const url = URL.parse(/^https?:\/\//i.test(address) ? address : `https://${bare}`)
        if (url === null) return { kind: 'nothing', why: 'This is not an address.', elsewhere: [] }
        const parts = url.pathname.split('/').filter(Boolean)
        if (url.hostname === 'bsky.app' && parts[0] === 'profile' && parts[1] !== undefined)
            return (
                (await blueskyAccount(decodeURIComponent(parts[1]), signal)) ?? {
                    kind: 'nothing',
                    why: 'No account answers there.',
                    elsewhere: [],
                }
            )
        const closed = closedNetwork(url.hostname)
        if (closed !== null) return cannot(closed)
        const source = readSourceAddress(url.href)
        if (source?.kind === 'repository' && source.address.startsWith('https://github.com/')) {
            const releases = `${source.address}/releases`
            const feed = await get(`${releases}.atom`, 'application/atom+xml', signal)
            return feed.ok
                ? feedAccount(
                      feed.body,
                      { name: source.name, network: 'github', url: releases },
                      []
                  )
                : {
                      kind: 'nothing',
                      why: 'This repository publishes no release, or is private.',
                      elsewhere: [],
                  }
        }
        // A site is often the very name of the account.
        const same =
            parts.length === 0 ? await blueskyAccount(bareHost(url.hostname), signal) : null
        if (same !== null) return same
        const user = /^@([\w.-]+)$/.exec(parts[0] ?? '')
        if (user !== null) {
            const found = await mastodonAccount(url.host, user[1]!, signal)
            if (found !== null) return found
        }
        return siteAccount(url.href, signal)
    }

    return {
        async read(wanted: string, signal?: AbortSignal): Promise<AccountRead> {
            try {
                return await route(wanted, signal)
            } catch (error) {
                return {
                    kind: 'nothing',
                    why:
                        error instanceof SourceHttpError
                            ? error.message
                            : 'What is published there could not be read.',
                    elsewhere: [],
                }
            }
        },
    }
}

export type AccountReader = ReturnType<typeof createAccountReader>
