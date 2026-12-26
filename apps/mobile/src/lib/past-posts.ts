import type { PostdotClient } from '@postdot/client'
import type {
    PastPostsProblem,
    PastPostsRange,
    PastPostsState,
    PastPostsUnsupported,
} from '@postdot/core'

import { unwrap } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

export interface PastPostsImport {
    readonly state: PastPostsState
    readonly problem: PastPostsProblem | null
    readonly range: PastPostsRange
    readonly copyPictures: boolean
    readonly brought: number
}

/** A channel with an import, or with posts that came from one. */
export interface PastPostsChannel {
    readonly channelId: string
    readonly import: PastPostsImport | null
    readonly imported: number
}

/** What can be brought to a channel, or why not. */
export interface PastPostsStatus {
    readonly available: boolean
    readonly unavailable: PastPostsUnsupported | null
    /** The network bills each post that is read. */
    readonly billed: boolean
    readonly limits: { readonly posts: number; readonly pictureBytes: number }
    readonly imported: number
    readonly removes: number
    readonly keeps: number
}

interface PastPostsRequest {
    readonly range: PastPostsRange
    readonly copyPictures: boolean
    readonly maximum?: number
}

/** The routes the shared client type leaves out, as the server declares them. */
interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}
interface ChannelRoute {
    readonly 'past-posts': {
        get(): Promise<Answer<PastPostsStatus>>
        post(body: PastPostsRequest): Promise<Answer<PastPostsStatus>>
        delete(): Promise<Answer<{ readonly removed: number; readonly kept: number }>>
        readonly stop: { post(): Promise<Answer<PastPostsStatus>> }
    }
}
interface ProjectRoute {
    readonly 'past-posts': {
        get(): Promise<Answer<{ readonly channels: readonly PastPostsChannel[] }>>
    }
}

const channelRoute = (client: PostdotClient, projectId: string, channelId: string) =>
    (client.api.projects({ projectId }).channels({ channelId }) as unknown as ChannelRoute)[
        'past-posts'
    ]

export async function listPastPosts(
    client: PostdotClient,
    projectId: string
): Promise<readonly PastPostsChannel[]> {
    const project = client.api.projects({ projectId }) as unknown as ProjectRoute
    return unwrap(await project['past-posts'].get()).channels
}

export async function getPastPosts(
    client: PostdotClient,
    projectId: string,
    channelId: string
): Promise<PastPostsStatus> {
    return unwrap(await channelRoute(client, projectId, channelId).get())
}

export async function bringPastPosts(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    input: PastPostsRequest
): Promise<void> {
    unwrap(await channelRoute(client, projectId, channelId).post(input))
}
export async function stopPastPosts(
    client: PostdotClient,
    projectId: string,
    channelId: string
): Promise<void> {
    unwrap(await channelRoute(client, projectId, channelId).stop.post())
}
export async function removePastPosts(
    client: PostdotClient,
    projectId: string,
    channelId: string
): Promise<void> {
    unwrap(await channelRoute(client, projectId, channelId).delete())
}

export const pastPostsRunning = (current: Pick<PastPostsImport, 'state'> | null | undefined) =>
    current?.state === 'queued' || current?.state === 'running'

/** Why there is nothing to bring, in the words of Studio. */
export function pastPostsRefusal(reason: PastPostsStatus['unavailable']): StudioMessageKey {
    switch (reason) {
        case 'no_reliable_history':
            return studioKey('past_posts_no_history_message')
        case 'wider_authorization':
            return studioKey('past_posts_wider_message')
        case 'billed_reads_off':
            return studioKey('past_posts_billed_off_message')
        default:
            return studioKey('past_posts_not_connected_message')
    }
}

/** Why an import stopped on the way, in the words of Studio. */
export function pastPostsProblem(problem: PastPostsProblem | null): StudioMessageKey {
    switch (problem) {
        case 'reconnect':
            return studioKey('past_posts_reconnect_message')
        case 'forbidden':
            return studioKey('past_posts_forbidden_message')
        case 'missing_permission':
            return studioKey('past_posts_permission_message')
        case 'channel_changed':
            return studioKey('past_posts_changed_message')
        default:
            return studioKey('past_posts_unavailable_message')
    }
}

/** The number a person typed, when a network that bills may read that many. */
export function pastPostsMaximum(typed: string): number | null {
    const value = Number(typed.trim())
    return Number.isInteger(value) && value >= 5 && value <= 10_000 ? value : null
}
