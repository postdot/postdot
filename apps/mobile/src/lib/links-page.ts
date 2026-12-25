import type { PostdotClient } from '@postdot/client'
import type { LinksPage, LinksPageContent, LinksPageLink } from '@postdot/core'

import { MobileApiError, parseApiError } from './api'

/**
 * The page of links of a project. The shared client type leaves these routes out, so they are
 * typed here as the server declares them.
 */

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

export interface LinksPageState {
    readonly page: LinksPage & { readonly url: string | null }
    readonly suggestedName: string
    readonly canEdit: boolean
    readonly canPublish: boolean
}

export interface LinksPageChannel {
    readonly id: string
    readonly name: string
    /** The platform it publishes on, or null for one Postdot has no name for. */
    readonly network: string | null
    readonly problem: 'closed_network' | 'archived' | null
}

export interface LinksPagePost {
    readonly id: string
    readonly label: string
    readonly hidden: boolean
    readonly pinned: boolean
}

export interface LinksPageChanges {
    readonly name?: string
    readonly enabled?: boolean
    readonly content?: Partial<LinksPageContent>
}

interface LinksPageRoutes {
    get(): Promise<Answer<LinksPageState>>
    put(body: LinksPageChanges & { readonly revision: number }): Promise<Answer<LinksPageState>>
    readonly channels: {
        get(): Promise<Answer<{ readonly channels: readonly LinksPageChannel[] }>>
    }
    readonly preview: {
        post(body: {
            readonly content: Partial<LinksPageContent>
        }): Promise<Answer<{ readonly posts: readonly LinksPagePost[] }>>
    }
}

const routes = (client: PostdotClient, projectId: string) =>
    (
        client.api.projects({ projectId }) as unknown as {
            readonly 'links-page': LinksPageRoutes
        }
    )['links-page']

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

export interface LinksPageView extends LinksPageState {
    readonly channels: readonly LinksPageChannel[]
    /** The posts to choose from; none for someone who only reads the project. */
    readonly posts: readonly LinksPagePost[]
}

/** The page, with what it can show. One nobody has written yet begins from the public channels. */
export async function readLinksPage(
    client: PostdotClient,
    projectId: string
): Promise<LinksPageView> {
    const route = routes(client, projectId)
    const [state, { channels }] = await Promise.all([
        route.get().then(read),
        route.channels.get().then(read),
    ])
    const content =
        state.page.revision > 0
            ? state.page.content
            : {
                  ...state.page.content,
                  channelIds: channels
                      .filter(channel => channel.problem === null)
                      .map(channel => channel.id),
              }
    const { posts } = state.canEdit ? read(await route.preview.post({ content })) : { posts: [] }
    return { ...state, page: { ...state.page, content }, channels, posts }
}

export async function saveLinksPage(
    client: PostdotClient,
    projectId: string,
    page: Pick<LinksPage, 'content' | 'revision'>,
    { content, ...changes }: LinksPageChanges
): Promise<LinksPageState['page']> {
    const saved = read(
        await routes(client, projectId).put({
            ...changes,
            revision: page.revision,
            // The first save also keeps the channels the page began from.
            ...(content === undefined && page.revision > 0
                ? {}
                : { content: page.revision > 0 ? content : { ...page.content, ...content } }),
        })
    )
    return saved.page
}

export const linksPageRefusal = (error: unknown): string | null =>
    error instanceof MobileApiError ? error.code : null

/** The links with one of them a place up or down. */
export function moveLink(
    links: readonly LinksPageLink[],
    id: string,
    step: -1 | 1
): readonly LinksPageLink[] {
    const from = links.findIndex(link => link.id === id)
    const to = from + step
    if (from < 0 || to < 0 || to >= links.length) return links
    const next = [...links]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
}
