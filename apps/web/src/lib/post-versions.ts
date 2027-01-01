import type { PostVersions, VoiceNote } from '@postdot/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState } from 'react'

import { ApiError, client, unwrap } from '@/lib/api-transport'
import { withCadenceConfirmation } from '@/lib/cadence-confirmation'

/** Versions of a post to choose from, and what a project keeps of how it speaks (ADR-121). */

const versionsRoute = ({ projectId, id }: { projectId: string; id: string }) =>
    client.api.projects({ projectId })['post-versions']({ versionsId: id })
const noteRoute = ({ projectId, id }: { projectId: string; id: string }) =>
    client.api.projects({ projectId }).voice({ noteId: id })

interface Live<Value> {
    readonly value: Value | undefined
    /** It is gone, or closed to this person. */
    readonly missing: boolean
    readonly pending: boolean
    /** The code of what went wrong; null when nothing did. */
    readonly failed: string | null
    readonly change: (work: () => Promise<Value>) => Promise<boolean>
}

/** Something a conversation shows live: read again when the conversation moves. */
export function useLive<Value>(
    key: readonly unknown[],
    read: () => Promise<Value>,
    moved: unknown
): Live<Value> {
    const queries = useQueryClient()
    const query = useQuery({ queryKey: key, queryFn: read, refetchOnMount: 'always', retry: 1 })
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState<string | null>(null)
    const again = useEffectEvent(() => {
        if (query.isFetched) void queries.invalidateQueries({ queryKey: key })
    })
    useEffect(() => again(), [moved])
    return {
        value: query.data,
        missing: query.isError && query.data === undefined,
        pending,
        failed,
        async change(work) {
            setPending(true)
            setFailed(null)
            try {
                queries.setQueryData(key, await work())
                return true
            } catch (error) {
                setFailed(error instanceof ApiError ? error.code : '')
                await queries.invalidateQueries({ queryKey: key })
                return false
            } finally {
                setPending(false)
            }
        },
    }
}

export function usePostVersions(projectId: string, id: string, moved: unknown) {
    const route = versionsRoute({ projectId, id })
    const key = ['post-versions', projectId, id] as const
    const queries = useQueryClient()
    const live = useLive<PostVersions>(key, async () => unwrap(await route.get()), moved)
    const { value, change } = live
    return {
        ...live,
        /** Moves a channel-less set onto channels that exist now; silence when it cannot. */
        place: async (channelIds: readonly string[]) => {
            try {
                queries.setQueryData(
                    key,
                    await unwrap(
                        await route.channels.post({
                            channels: [...channelIds],
                            revision: value!.revision,
                        })
                    )
                )
            } catch {
                // Read-only here, or already placed: the card stays as it is.
            }
        },
        take: (position: number) =>
            change(async () =>
                unwrap(
                    await route.take.post({
                        versions: [position + 1],
                        revision: value!.revision,
                    })
                )
            ),
        leave: () =>
            change(async () => unwrap(await route.leave.post({ revision: value!.revision }))),
        plan: () =>
            change(() =>
                withCadenceConfirmation(async confirmation =>
                    unwrap(
                        await route.plan.post({
                            revision: value!.revision,
                            times: Object.fromEntries(
                                value!.channels.map(channel => [channel.id, channel.scheduledAt])
                            ),
                            ...(confirmation === undefined ? {} : { confirmation }),
                        })
                    )
                )
            ),
    }
}

export function useVoiceNote(projectId: string, id: string, moved: unknown) {
    const route = noteRoute({ projectId, id })
    const live = useLive<VoiceNote>(
        ['voice-note', projectId, id],
        async () => unwrap(await route.get()),
        moved
    )
    return {
        ...live,
        answer: (keep: boolean, statement?: string) =>
            live.change(async () =>
                unwrap(
                    await route.answer.post({
                        keep,
                        ...(statement === undefined ? {} : { statement }),
                    })
                )
            ),
    }
}
