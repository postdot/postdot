import { looksInSources, type ActivityView } from '@postdot/core/assistant-conversation'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'

import { subscribeDotsWorkspaceChanged } from '@/components/assistant-workspace-context'
import {
    dotLinesKey,
    dotsKey,
    mergeAround,
    mergeNewer,
    mergeNewest,
    mergeOlder,
    readLines,
    readLinesAfter,
    readLinesAround,
    readLinesAt,
    trimConversation,
    useDotsClient,
    type DotConversation,
    type DotLinesPage,
} from '@/lib/dots'
import type { ProjectRealtimeEventSourceLike } from '@/lib/project-realtime'
import { openEventSource } from '@/lib/shared-event-source'
import { usePageVisible } from '@/lib/use-page-visible'

/** How many lines stay read at once, whichever way the person came: the far end is read again on the way back. */
const mostKept = 400

interface Live {
    readonly running: boolean
    /** The answer as it is written, while the person waits for it. */
    readonly partial: string
    /** It is looking in the sources of its projects. */
    readonly searching: boolean
}
const quiet: Live = { running: false, partial: '', searching: false }
const retryMs = [1_000, 3_000, 10_000, 30_000]

/** The conversation of a dot: what was said, and what is being written now. */
export function useDotConversation(dotId: string) {
    const client = useDotsClient()
    const key = dotLinesKey(dotId)
    const lines = useQuery(
        {
            queryKey: key,
            queryFn: async ({ signal }) =>
                mergeNewest(
                    client.getQueryData<DotConversation>(key),
                    await readLines(dotId, undefined, signal)
                ),
            staleTime: 0,
            retry: 1,
        },
        client
    )

    const reading = useRef<Promise<boolean> | null>(null)
    /** Reads one more page of the past; false once there is none. */
    function readOlder(): Promise<boolean> {
        reading.current ??= (async () => {
            const known = client.getQueryData<DotConversation>(key)
            if (known === undefined || known.complete) return false
            const page = await readLines(dotId, known.lines[0]?.id)
            client.setQueryData<DotConversation>(key, current =>
                current === undefined
                    ? current
                    : trimConversation(mergeOlder(current, page), mostKept, 'oldest')
            )
            return true
        })().finally(() => {
            reading.current = null
        })
        return reading.current
    }

    const readingNewer = useRef<Promise<boolean> | null>(null)
    /** Reads one more page towards the newest; false once the end is here. */
    function readNewer(): Promise<boolean> {
        readingNewer.current ??= (async () => {
            const known = client.getQueryData<DotConversation>(key)
            if (known === undefined || known.hasNewer !== true) return false
            const page = await readLinesAfter(dotId, known.lines.at(-1)?.id ?? 0)
            client.setQueryData<DotConversation>(key, current =>
                current === undefined
                    ? current
                    : trimConversation(mergeNewer(current, page), mostKept, 'newest')
            )
            return page.lines.length > 0
        })().finally(() => {
            readingNewer.current = null
        })
        return readingNewer.current
    }

    const jumped = useRef(0)
    /**
     * Reads the page that holds a line directly, and reads from there. Null when
     * a newer jump took its place while it was asked for.
     */
    const jumpToLine = useCallback(
        async (to: number | { readonly at: number }): Promise<DotLinesPage | null> => {
            const token = ++jumped.current
            const page = await (
                typeof to === 'number' ? readLinesAround(dotId, to) : readLinesAt(dotId, to.at)
            ).catch(() => null)
            if (page === null || token !== jumped.current) return null
            client.setQueryData<DotConversation>(key, () => mergeAround(page))
            return page
        },
        [client, dotId, key]
    )

    /** Comes back to the newest page, letting the page that was read go. */
    const goNewest = useCallback(async (): Promise<boolean> => {
        const token = ++jumped.current
        const page = await readLines(dotId, undefined).catch(() => null)
        if (page === null || token !== jumped.current) return false
        client.setQueryData<DotConversation>(key, () => mergeNewest(undefined, page))
        return true
    }, [client, dotId, key])

    const [live, setLive] = useState(quiet)
    const [connected, setConnected] = useState(true)
    const liveRunningRef = useRef(false)
    liveRunningRef.current = live.running
    // A browser holds six connections to a site over plain HTTP, all its tabs together.
    // Hidden tabs immediately release their bot stream so at least three connections stay free.
    const visible = usePageVisible(0)
    /** Set when a bot event arrived or a turn was running while this tab was hidden. */
    const dirtyWhileHidden = useRef<string | null>(null)
    useEffect(() => {
        if (visible) return
        if (liveRunningRef.current) dirtyWhileHidden.current = dotId
        return subscribeDotsWorkspaceChanged(() => {
            dirtyWhileHidden.current = dotId
        })
    }, [dotId, visible])
    useEffect(() => {
        if (!visible) return
        let source: ProjectRealtimeEventSourceLike | undefined
        let retry: ReturnType<typeof setTimeout> | undefined
        let failures = 0
        const readAgain = () => {
            void client.invalidateQueries({ queryKey: dotLinesKey(dotId) })
            void client.invalidateQueries({ queryKey: dotsKey })
        }
        // A finished turn may have added or removed a source: the open page's lists follow.
        const refreshSources = () => {
            void client.invalidateQueries({
                predicate: query =>
                    query.queryKey[0] === 'project' &&
                    (query.queryKey.includes('sources') || query.queryKey.includes('services')),
            })
        }
        function connect() {
            const stream = openEventSource(
                `/api/assistant/dots/${encodeURIComponent(dotId)}/stream`,
                { withCredentials: false }
            )
            source = stream
            stream.addEventListener('open', () => {
                if (failures > 0 || dirtyWhileHidden.current === dotId) readAgain()
                dirtyWhileHidden.current = null
                failures = 0
                setConnected(true)
                setLive(quiet)
            })
            stream.addEventListener('change', event => {
                const { change } = JSON.parse(event.data) as { change: 'lines' | 'turn' | 'dot' }
                if (change === 'dot') {
                    for (const name of ['dot-memory', 'dot-waking', 'dot-permissions'])
                        void client.invalidateQueries({ queryKey: [name, dotId] })
                    void client.invalidateQueries({ queryKey: dotsKey })
                } else {
                    readAgain()
                    if (change === 'turn') refreshSources()
                }
            })
            stream.addEventListener('frame', event => {
                const frame = JSON.parse(event.data) as {
                    running?: boolean
                    partial?: { reset: boolean; append: string }
                    activity?: ActivityView | null
                }
                setLive(current => ({
                    running: frame.running ?? current.running,
                    searching:
                        frame.running !== false &&
                        (frame.activity === undefined
                            ? current.searching
                            : (frame.activity?.tools ?? []).some(
                                  tool => tool.status !== 'done' && looksInSources(tool.name)
                              )),
                    partial:
                        frame.running === false
                            ? ''
                            : frame.partial === undefined
                              ? current.partial
                              : (frame.partial.reset ? '' : current.partial) + frame.partial.append,
                }))
            })
            stream.addEventListener('error', () => {
                stream.close()
                if (source !== stream) return
                // One blip says nothing yet; what was missed is read again at once.
                if (failures > 0) setConnected(false)
                readAgain()
                retry = setTimeout(connect, retryMs[Math.min(failures++, retryMs.length - 1)])
            })
        }
        const again = () => {
            clearTimeout(retry)
            source?.close()
            connect()
        }
        connect()
        window.addEventListener('online', again)
        return () => {
            window.removeEventListener('online', again)
            clearTimeout(retry)
            const last = source
            source = undefined
            last?.close()
        }
    }, [client, dotId, visible])

    return { lines, readOlder, readNewer, jumpToLine, goNewest, live, connected }
}

/** Whether the browser says it has a network. */
export function useOnline() {
    const [online, setOnline] = useState(() => navigator.onLine)
    useEffect(() => {
        const update = () => setOnline(navigator.onLine)
        window.addEventListener('online', update)
        window.addEventListener('offline', update)
        return () => {
            window.removeEventListener('online', update)
            window.removeEventListener('offline', update)
        }
    }, [])
    return online
}
