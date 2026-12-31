import { readSourceAddress, unsupportedSocialSource, type ReadingNetwork } from '@postdot/core'

import {
    cut,
    publicPostsMax,
    readHtml,
    type FoundAccount,
    type PublicAccount,
    type PublicAccountReader,
} from '../../providers/public-account-contract'
import { looksLikeFeed, parseFeed } from '../feeds/feed-parse'
import { decodeHttpText, SourceHttpError, type SourceHttpClient } from '../sources/source-http'

/**
 * Reads what an account publishes where anybody may read it: the networks with a public door, the
 * feed of a site and the releases of a repository. Nothing is signed in, and nothing is guessed.
 */

export interface ReadAccount extends PublicAccount {
    readonly network: ReadingNetwork
    /** The name of the network or the service; null for a site. */
    readonly place: string | null
}
export type AccountRead =
    | { readonly kind: 'read'; readonly account: ReadAccount }
    /** Only a name: these are the accounts that carry it, and where. */
    | {
          readonly kind: 'which'
          readonly place: string
          readonly found: readonly FoundAccount[]
      }
    | { readonly kind: 'nothing'; readonly why: string; readonly elsewhere: readonly string[] }

const feedPaths = ['/feed', '/rss.xml', '/feed.xml', '/atom.xml', '/index.xml']

export function createAccountReader(
    { request }: Pick<SourceHttpClient, 'request'>,
    networks: readonly PublicAccountReader[]
) {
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

    const nothing = (why: string): AccountRead => ({ kind: 'nothing', why, elsewhere: [] })

    /** The other places a page points at, once each. */
    const places = (links: readonly string[], own: string) =>
        [...new Set(links)]
            .filter(link => {
                const url = URL.parse(link)
                return (
                    url !== null &&
                    link !== own &&
                    (unsupportedSocialSource(url.hostname) !== null ||
                        networks.some(network => network.owns(link)) ||
                        /^\/@[^/]+\/?$/.test(url.pathname))
                )
            })
            .slice(0, 8)

    function feedAccount(
        document: string,
        about: Pick<ReadAccount, 'network' | 'place' | 'url'> & { readonly name?: string },
        elsewhere: readonly string[]
    ): AccountRead {
        const feed = parseFeed(document)
        return {
            kind: 'read',
            account: {
                name: about.name ?? (feed.title || new URL(about.url).hostname),
                network: about.network,
                place: about.place,
                url: about.url,
                posts: feed.items.slice(0, publicPostsMax).map(item => ({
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
            return feedAccount(page.body, { network: 'site', place: null, url: page.url }, [])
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
                    return feedAccount(
                        feed.body,
                        { network: 'site', place: null, url: page.url },
                        elsewhere
                    )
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

    async function route(wanted: string, signal?: AbortSignal): Promise<AccountRead> {
        const address = wanted.trim()
        const complete = /^https?:\/\//i.test(address)
        const bare = address.replace(/^@/, '')
        const url = URL.parse(complete ? address : `https://${bare}`)
        const owner = networks.find(network => network.owns(address))
        const isName = owner === undefined && !complete && !/[./]/.test(bare)
        if (isName) {
            const network = networks.find(item => item.search !== undefined)
            return network === undefined
                ? nothing('This is not an address.')
                : {
                      kind: 'which',
                      place: network.name,
                      found: await network.search!(bare, json, signal),
                  }
        }
        // A network that shows nothing in public is not asked.
        const closed = (owner ?? url === null) ? null : unsupportedSocialSource(url.hostname)
        if (closed !== null) return nothing(`Postdot cannot read ${closed} in public.`)
        const source = url === null ? null : readSourceAddress(url.href)
        if (source?.kind === 'repository' && source.service === 'github') {
            const releases = `${source.address}/releases`
            const feed = await get(`${releases}.atom`, 'application/atom+xml', signal)
            return feed.ok
                ? feedAccount(
                      feed.body,
                      { name: source.name, network: 'repository', place: 'GitHub', url: releases },
                      []
                  )
                : nothing('This repository publishes no release, or is private.')
        }
        // A site is often the very name of the account.
        if (
            owner !== undefined ||
            url === null ||
            url.pathname === '/' ||
            /^\/@[^/]+\/?$/.test(url.pathname)
        )
            for (const network of owner === undefined ? networks : [owner]) {
                const account = await network.read(address, json, signal)
                if (account !== null)
                    return {
                        kind: 'read',
                        account: { ...account, network: 'account', place: network.name },
                    }
            }
        if (owner !== undefined || url === null) return nothing('No account answers there.')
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
