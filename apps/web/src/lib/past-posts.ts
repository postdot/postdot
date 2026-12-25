import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

import { client, unwrap } from '@/lib/api-transport'

const list = (projectId: string) => client.api.projects({ projectId })['past-posts']
const route = (projectId: string, channelId: string) =>
    client.api.projects({ projectId }).channels({ channelId })['past-posts']

const pastPostsKey = (projectId: string) => ['project', projectId, 'past-posts'] as const
export const channelPastPostsKey = (projectId: string, channelId: string) =>
    [...pastPostsKey(projectId), channelId] as const

const readChannel = async (projectId: string, channelId: string) =>
    unwrap(await route(projectId, channelId).get())
const readList = async (projectId: string) => unwrap(await list(projectId).get()).channels

export type PastPostsStatus = Awaited<ReturnType<typeof readChannel>>
export type PastPostsImport = NonNullable<PastPostsStatus['import']>
export type PastPostsChannel = Awaited<ReturnType<typeof readList>>[number]

export const bringPastPosts = async (
    projectId: string,
    channelId: string,
    input: { range: PastPostsImport['range']; copyPictures: boolean; maximum?: number }
) => unwrap(await route(projectId, channelId).post(input))
export const stopPastPosts = async (projectId: string, channelId: string) =>
    unwrap(await route(projectId, channelId).stop.post())
export const removePastPosts = async (projectId: string, channelId: string) =>
    unwrap(await route(projectId, channelId).delete())

export const pastPostsRunning = (current: Pick<PastPostsImport, 'state'> | null | undefined) =>
    current?.state === 'queued' || current?.state === 'running'

const followMs = 2_000

/** Where the past posts of one channel stand, read again while they arrive. */
export function useChannelPastPosts(projectId: string, channelId: string, enabled = true) {
    return useQuery({
        queryKey: channelPastPostsKey(projectId, channelId),
        queryFn: () => readChannel(projectId, channelId),
        enabled,
        refetchInterval: query => (pastPostsRunning(query.state.data?.import) ? followMs : false),
    })
}

/**
 * The channels with an import, for the rows of a list. The posts themselves are read again when
 * one ends: nothing else announces them, since an import tells nobody.
 */
export function useProjectPastPosts(projectId: string, enabled: boolean) {
    const queryClient = useQueryClient()
    const query = useQuery({
        queryKey: pastPostsKey(projectId),
        queryFn: () => readList(projectId),
        enabled,
        refetchInterval: current =>
            current.state.data?.some(channel => pastPostsRunning(channel.import))
                ? followMs
                : false,
    })
    const running = query.data?.filter(channel => pastPostsRunning(channel.import)).length ?? 0
    const before = useRef(running)
    useEffect(() => {
        if (before.current > running) void refreshPosts(queryClient, projectId)
        before.current = running
    }, [projectId, queryClient, running])
    return new Map(query.data?.map(channel => [channel.channelId, channel]))
}

/** Every list that shows posts, after some came in or left. */
export async function refreshPosts(
    queryClient: ReturnType<typeof useQueryClient>,
    projectId: string
) {
    await queryClient.invalidateQueries({ queryKey: ['project', projectId] })
}

const offerKey = (channelId: string) => `postdot:past-posts-offer:${channelId}`
const offerMs = 24 * 60 * 60 * 1_000

/** Once, when an account was just connected: never again after an answer. */
export function pastPostsOffered(channelId: string, connectedAt: number, now = Date.now()) {
    if (now - connectedAt > offerMs) return false
    try {
        return localStorage.getItem(offerKey(channelId)) === null
    } catch {
        return false
    }
}
export function answerPastPostsOffer(channelId: string) {
    try {
        localStorage.setItem(offerKey(channelId), '1')
    } catch {
        // Without storage the offer is not made at all.
    }
}
