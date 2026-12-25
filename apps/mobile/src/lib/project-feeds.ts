import type { PostdotClient } from '@postdot/client'

import { MobileApiError, parseApiError } from './api'
import { refusalWord } from './refusals'
import { studioKey, type StudioMessageKey, type StudioMessageParams } from './studio-messages'

/** The RSS and Atom feeds of a project: what they bring in becomes drafts. */

export interface Feed {
    readonly id: string
    readonly url: string
    readonly title: string | null
    readonly enabled: boolean
    readonly nextPollAt: number | null
    readonly lastError: string | null
}

export interface ProjectFeeds {
    readonly feeds: readonly Feed[]
    readonly enabled: boolean
    readonly installationEnabled: boolean
    readonly canManage: boolean
}

export interface FeedItem {
    readonly id: string
    readonly title: string
    readonly link: string
    readonly summary: string | null
    readonly publishedAt: number | null
    readonly seenAt: number
    /** The draft it became. */
    readonly postId: string | null
}

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

/** The routes the shared client type leaves out, as the server declares them. */
interface FeedRoutes {
    (args: { readonly feedId: string }): {
        patch(body: {
            readonly title?: string | null
            readonly enabled?: boolean
        }): Promise<Answer<unknown>>
        delete(): Promise<Answer<unknown>>
    }
    get(): Promise<Answer<ProjectFeeds>>
    post(body: { readonly url: string; readonly title: string | null }): Promise<Answer<unknown>>
    readonly items: {
        get(options: {
            readonly query: { readonly feedId: string; readonly limit: number }
        }): Promise<Answer<{ readonly items: readonly FeedItem[] }>>
    }
    readonly settings: { put(body: { readonly enabled: boolean }): Promise<Answer<unknown>> }
}

const routes = (client: PostdotClient, projectId: string) =>
    (client.api.projects({ projectId }) as unknown as { readonly feeds: FeedRoutes }).feeds

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

export async function readFeeds(client: PostdotClient, projectId: string) {
    return read(await routes(client, projectId).get())
}

export async function setFeedsEnabled(client: PostdotClient, projectId: string, enabled: boolean) {
    read(await routes(client, projectId).settings.put({ enabled }))
}

export async function addFeed(client: PostdotClient, projectId: string, url: string) {
    read(await routes(client, projectId).post({ url, title: null }))
}

export async function changeFeed(
    client: PostdotClient,
    projectId: string,
    feedId: string,
    change: { readonly title?: string | null; readonly enabled?: boolean }
) {
    read(await routes(client, projectId)({ feedId }).patch(change))
}

export async function removeFeed(client: PostdotClient, projectId: string, feedId: string) {
    read(await routes(client, projectId)({ feedId }).delete())
}

export async function listFeedItems(client: PostdotClient, projectId: string, feedId: string) {
    return read(await routes(client, projectId).items.get({ query: { feedId, limit: 100 } })).items
}

export const feedRefusal = (error: unknown): StudioMessageKey =>
    error instanceof MobileApiError && error.code === 'invalid_url'
        ? studioKey('feeds_invalid_url_message')
        : refusalWord(error)

/** Where a feed lives: host and path, without the scheme. */
export function feedAddress(url: string): string {
    const [, host = url, path = ''] = /^[a-z]+:\/\/([^/?#]+)([^?#]*)/iu.exec(url) ?? []
    return `${host}${path === '/' ? '' : path}`
}

export const feedName = ({ title, url }: Pick<Feed, 'title' | 'url'>): string =>
    title?.trim() || feedAddress(url)

/** The server only reads public addresses, over https, without a password or a fragment. */
export const isFeedAddress = (typed: string): boolean =>
    /^https:\/\/[^\s/?#@]+(?:[/?][^\s#]*)?$/iu.test(typed)

const failures: Readonly<Record<string, StudioMessageKey>> = {
    response_too_large: studioKey('feeds_error_too_large_message'),
    too_large: studioKey('feeds_error_too_large_message'),
    too_deep: studioKey('feeds_error_too_deep_message'),
    malformed: studioKey('feeds_error_malformed_message'),
    not_a_feed: studioKey('feeds_error_not_feed_message'),
}

/** What the last check met, in words. Null for what Studio also shows as the server wrote it. */
export function feedFailure(
    error: string
): readonly [key: StudioMessageKey, params?: StudioMessageParams] | null {
    const code = error.trim()
    const known = failures[code]
    if (known !== undefined) return [known]
    if (code.startsWith('invalid_url')) return [studioKey('feeds_error_invalid_url_message')]
    const redirect = /^redirect_not_followed:.*?\b(\d{3})\b/u.exec(code)
    if (redirect)
        return [studioKey('feeds_error_redirect_message'), { status: Number(redirect[1]) }]
    const answered = /the feed answered (\d{3})/u.exec(code)
    if (answered)
        return [studioKey('feeds_error_answered_message'), { status: Number(answered[1]) }]
    return null
}
