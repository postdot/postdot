import { looksInSources, type ActivityView } from '@postdot/core/assistant-conversation'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import {
    dotLinesKey,
    dotsKey,
    mergeNewest,
    mergeOlder,
    readLines,
    useDotsClient,
    type DotConversation,
} from '@/lib/dots'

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
                current === undefined ? current : mergeOlder(current, page)
            )
            return true
        })().finally(() => {
            reading.current = null
        })
        return reading.current
    }

    const [live, setLive] = useState(quiet)
    const [connected, setConnected] = useState(true)
    useEffect(() => {
        let source: EventSource | undefined
        let retry: ReturnType<typeof setTimeout> | undefined
        let failures = 0
        const readAgain = () => {
            void client.invalidateQueries({ queryKey: dotLinesKey(dotId) })
            void client.invalidateQueries({ queryKey: dotsKey })
        }
        function connect() {
            const stream = new EventSource(
                `/api/assistant/dots/${encodeURIComponent(dotId)}/stream`
            )
            source = stream
            stream.addEventListener('open', () => {
                if (failures > 0) readAgain()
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
                } else readAgain()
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
    }, [client, dotId])

    return { lines, readOlder, live, connected }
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
