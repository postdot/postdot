import { readStudioMessage, type PanelMessage } from '@postdot/core/extension-panel'
import { Button } from '@postdot/ui/components/button'
import { useEffect, useEffectEvent, useRef, useState } from 'react'

import {
    callAsPerson,
    ConnectionError,
    lentTabKey,
    pausedKey,
    type Connection,
} from '../connection'
import { forgetHandover, handoverKey, savedHandover } from '../handover'
import type { LentTab } from '../lent-tab'
import { say } from '../words'
import { useKept } from './kept'

type Problem = 'studio_blocked' | 'work_right' | 'offline'

/** Longer than a slow phone line needs. Past it, something between them refuses the frame. */
const patienceMs = 20_000

/**
 * The person's own Studio, with their own session. The server lets this one extension hold it, for
 * as long as it is connected.
 */
export function StudioFrame({
    connection,
    windowId,
    onEnded,
}: {
    readonly connection: Connection
    readonly windowId: number
    readonly onEnded: () => void
}) {
    const frame = useRef<HTMLIFrameElement>(null)
    const [attempt, setAttempt] = useState(0)
    const [address, setAddress] = useState<string>()
    /** How many pages of Studio said they listen: each one has to be told everything again. */
    const [ready, setReady] = useState(0)
    const [problem, setProblem] = useState<Problem | null>(null)
    const lent = useKept<LentTab>(lentTabKey)
    const handover = useKept<object>(handoverKey(windowId))

    const ended = useEffectEvent(onEnded)
    useEffect(() => {
        let current = true
        setProblem(null)
        setAddress(undefined)
        setReady(0)
        async function open() {
            const response = await callAsPerson('/api/extension/studio-frame', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ origin: location.origin }),
            })
            if (!current) return
            if (response.status === 403) return setProblem('work_right')
            if (response.status >= 502) return setProblem('offline')
            if (!response.ok) return setProblem('studio_blocked')
            const { ticket } = (await response.json()) as { ticket: string }
            setAddress(
                `${connection.origin}/api/extension/studio?ticket=${encodeURIComponent(ticket)}`
            )
        }
        open().catch((error: unknown) => {
            if (!current) return
            if (error instanceof ConnectionError && error.problem === 'session_ended') ended()
            else setProblem('offline')
        })
        return () => {
            current = false
        }
    }, [attempt, connection.origin])

    useEffect(() => {
        const listen = (event: MessageEvent) => {
            if (event.source !== frame.current?.contentWindow || event.origin !== connection.studio)
                return
            const message = readStudioMessage(event.data)
            if (message?.type === 'postdot:ready') {
                setReady(count => count + 1)
                setProblem(null)
            } else if (message?.type === 'postdot:taken') void forgetHandover(windowId, message.id)
        }
        addEventListener('message', listen)
        return () => removeEventListener('message', listen)
    }, [connection.studio, windowId])

    useEffect(() => {
        if (address === undefined || ready > 0) return
        const timer = setTimeout(() => setProblem('studio_blocked'), patienceMs)
        return () => clearTimeout(timer)
    }, [address, ready])

    const host = lent?.origin ? new URL(lent.origin).host : null
    const working = lent?.working === true
    const paused = useKept<boolean>(pausedKey)
    useEffect(() => {
        if (paused !== true) return
        const message: PanelMessage = { type: 'postdot:stop' }
        frame.current?.contentWindow?.postMessage(message, connection.studio)
    }, [paused, connection.studio])
    useEffect(() => {
        const tell = (message: PanelMessage) =>
            frame.current?.contentWindow?.postMessage(message, connection.studio)
        if (ready === 0) return
        tell({ type: 'postdot:tab', tab: host === null ? null : { host, working } })
    }, [ready, host, working, connection.studio])
    useEffect(() => {
        if (ready === 0 || !handover) return
        void savedHandover(windowId).then(kept => {
            if (kept !== null)
                frame.current?.contentWindow?.postMessage(
                    { type: 'postdot:handover', handover: kept } satisfies PanelMessage,
                    connection.studio
                )
        })
    }, [ready, handover, windowId, connection.studio])

    if (problem !== null)
        return (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
                <p role="alert" className="text-sm">
                    {say(problem)}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={() => setAttempt(count => count + 1)}>
                        {say('try_again')}
                    </Button>
                    <Button
                        variant="ghost"
                        onClick={() =>
                            void chrome.tabs.create({ url: `${connection.studio}/dashboard` })
                        }>
                        {say('open_in_postdot')}
                    </Button>
                </div>
            </div>
        )
    return (
        <iframe
            ref={frame}
            title="Postdot"
            src={address}
            hidden={address === undefined}
            className="min-h-0 w-full flex-1 border-0"
            allow="clipboard-read; clipboard-write; microphone; publickey-credentials-get"
        />
    )
}
