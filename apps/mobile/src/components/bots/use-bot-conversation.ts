import { looksInSources, type ActivityView } from '@postdot/core/assistant-conversation'
import {
    mergeAround,
    mergeNewer,
    mergeNewest,
    mergeOlder,
    type DotConversation,
    type DotLine,
    type DotList,
} from '@postdot/core/bot-conversation'
import { useCallback, useEffect, useRef, useState } from 'react'

import { followBots } from '../../lib/assistant-stream'
import { readBotLines, readBotLinesAfter, readBotLinesAround } from '../../lib/bots'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'

interface Live {
    readonly running: boolean
    /** The answer as it is written, while the person waits for it. */
    readonly partial: string
    /** It is looking in the sources of its projects. */
    readonly searching: boolean
}
const QUIET: Live = { running: false, partial: '', searching: false }

interface TurnFrame {
    readonly running?: boolean
    readonly partial?: { readonly reset: boolean; readonly append: string }
    readonly activity?: ActivityView | null
}

/** The conversation of a bot: what was said, and what is being written now. */
export function useBotConversation(botId: string, inFront: boolean) {
    const { connection, projects } = useApp()
    const key = queryKeys.botLines(botId)
    const lines = useCachedQuery<DotConversation>(connection === null ? null : key, async () =>
        mergeNewest(queryCache.peek<DotConversation>(key), await readBotLines(connection!, botId))
    )

    const reading = useRef<Promise<boolean> | null>(null)
    /** Reads one more page of the past; false once there is none, or nobody answered. */
    const readOlder = useCallback((): Promise<boolean> => {
        reading.current ??= (async () => {
            const known = queryCache.peek<DotConversation>(key)
            if (connection === null || known === undefined || known.complete) return false
            const page = await readBotLines(connection, botId, known.lines[0]?.id)
            const now = queryCache.peek<DotConversation>(key)
            if (now === undefined) return false
            const stale = !queryCache.isFresh(key)
            queryCache.set(key, mergeOlder(now, page))
            // Newer lines were on their way: they are asked again.
            if (stale) queryCache.invalidate(key)
            return true
        })()
            .catch(() => false)
            .finally(() => {
                reading.current = null
            })
        return reading.current
    }, [connection, botId, key])

    const readingNewer = useRef<Promise<boolean> | null>(null)
    /** Reads one more page towards the newest, after a jump to an old one. */
    const readNewer = useCallback((): Promise<boolean> => {
        readingNewer.current ??= (async () => {
            const known = queryCache.peek<DotConversation>(key)
            if (connection === null || known?.hasNewer !== true) return false
            const page = await readBotLinesAfter(connection, botId, known.lines.at(-1)?.id ?? 0)
            const now = queryCache.peek<DotConversation>(key)
            // They jumped somewhere else meanwhile.
            if (now?.lines.at(-1)?.id !== known.lines.at(-1)?.id) return false
            queryCache.set(key, mergeNewer(now!, page))
            return true
        })()
            .catch(() => false)
            .finally(() => {
                readingNewer.current = null
            })
        return readingNewer.current
    }, [connection, botId, key])

    const jumped = useRef(0)
    /** Reads the page that holds a line, or a day; null when nobody answered or they went elsewhere. */
    const jumpTo = useCallback(
        async (to: number | { readonly at: number }): Promise<readonly DotLine[] | null> => {
            if (connection === null) return null
            const turn = ++jumped.current
            const page = await readBotLinesAround(connection, botId, to).catch(() => null)
            if (page === null || turn !== jumped.current) return null
            queryCache.set(key, mergeAround(page))
            return page.lines
        },
        [connection, botId, key]
    )
    /** Comes back to the newest page, letting the one that was read go. */
    const goNewest = useCallback(async (): Promise<boolean> => {
        if (connection === null) return false
        const turn = ++jumped.current
        const page = await readBotLines(connection, botId).catch(() => null)
        if (page === null || turn !== jumped.current) return false
        queryCache.set(key, mergeNewest(undefined, page))
        return true
    }, [connection, botId, key])

    const [live, setLive] = useState(QUIET)
    const [connected, setConnected] = useState(true)
    useEffect(() => {
        if (connection === null || !inFront) return
        const again = () => {
            queryCache.invalidate(queryKeys.botLines(botId))
            queryCache.invalidate(queryKeys.bots())
        }
        // A finished turn may have added or removed a source: the open page's lists follow.
        const refreshSources = () => {
            const dot = queryCache
                .peek<DotList>(queryKeys.bots())
                ?.dots.find(item => item.id === botId)
            if (dot === undefined) return
            const ids = dot.projects === 'all' ? projects.map(project => project.id) : dot.projects
            for (const projectId of ids) {
                queryCache.invalidate(queryKeys.projectSources(projectId))
                queryCache.invalidate(queryKeys.projectServices(projectId))
            }
        }
        const stop = followBots(connection, botId, {
            onOpen: () => {
                setConnected(true)
                setLive(QUIET)
                again()
            },
            onLost: () => setConnected(false),
            onEvent: (event, data) => {
                if (event === 'change') {
                    const { change } = data as { readonly change?: string }
                    if (change === 'dot') {
                        for (const stale of ['botMemory', 'botWaking', 'botPermissions'] as const)
                            queryCache.invalidate(queryKeys[stale](botId))
                        queryCache.invalidate(queryKeys.bots())
                    } else {
                        again()
                        if (change === 'turn') refreshSources()
                    }
                }
                if (event !== 'frame') return
                const { running, partial, activity } = data as TurnFrame
                setLive(now => ({
                    running: running ?? now.running,
                    searching:
                        running !== false &&
                        (activity === undefined
                            ? now.searching
                            : (activity?.tools ?? []).some(
                                  tool => tool.status !== 'done' && looksInSources(tool.name)
                              )),
                    partial:
                        running === false
                            ? ''
                            : partial === undefined
                              ? now.partial
                              : (partial.reset ? '' : now.partial) + partial.append,
                }))
            },
        })
        return () => {
            stop()
            setLive(QUIET)
        }
    }, [connection, botId, inFront, projects])

    return { lines, readOlder, readNewer, jumpTo, goNewest, live, connected }
}
