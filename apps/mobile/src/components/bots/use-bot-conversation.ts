import { mergeNewest, mergeOlder, type DotConversation } from '@postdot/core/bot-conversation'
import { useCallback, useEffect, useRef, useState } from 'react'

import { followBots } from '../../lib/assistant-stream'
import { readBotLines } from '../../lib/bots'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'

interface Live {
    readonly running: boolean
    /** The answer as it is written, while the person waits for it. */
    readonly partial: string
}
const QUIET: Live = { running: false, partial: '' }

interface TurnFrame {
    readonly running?: boolean
    readonly partial?: { readonly reset: boolean; readonly append: string }
}

/** The conversation of a bot: what was said, and what is being written now. */
export function useBotConversation(botId: string, inFront: boolean) {
    const { connection } = useApp()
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

    const [live, setLive] = useState(QUIET)
    const [connected, setConnected] = useState(true)
    useEffect(() => {
        if (connection === null || !inFront) return
        const again = () => {
            queryCache.invalidate(queryKeys.botLines(botId))
            queryCache.invalidate(queryKeys.bots())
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
                    } else again()
                }
                if (event !== 'frame') return
                const { running, partial } = data as TurnFrame
                setLive(now => ({
                    running: running ?? now.running,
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
    }, [connection, botId, inFront])

    return { lines, readOlder, live, connected }
}
