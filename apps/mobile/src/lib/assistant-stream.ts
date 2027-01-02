import type { Frame } from '@postdot/core/assistant-conversation'
import { fetch as expoFetch } from 'expo/fetch'

import type { SharedConnection } from './api'
import {
    parseConversationFrame,
    parseSharedEventFrame,
    readServerEvent,
    takeSharedEventFrames,
    type SharedTurnEvent,
} from './assistant-events'
import { reachability } from './reachability'

/** Reads one event stream of the server, a frame of text at a time, until it ends. */
async function readEvents(
    connection: SharedConnection,
    path: string,
    signal: AbortSignal,
    onFrame: (frame: string) => void
): Promise<void> {
    const headers: Record<string, string> = { accept: 'text/event-stream' }
    if (connection.credentials.kind === 'cookie') {
        headers.cookie = connection.credentials.cookie
    } else {
        headers.authorization = `Bearer ${connection.credentials.token}`
    }
    const response = await expoFetch(`${connection.serverUrl}${path}`, { headers, signal })
    if (!response.ok || response.body === null) {
        throw new Error(`events refused (${response.status})`)
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done || signal.aborted) return
            if (value === undefined) continue
            buffer += decoder.decode(value, { stream: true })
            const { frames, rest } = takeSharedEventFrames(buffer)
            buffer = rest
            for (const frame of frames) onFrame(frame)
        }
    } finally {
        try {
            await reader.cancel()
        } catch {
            // A closed stream is the normal end of a read.
        }
    }
}

/** Follows a private conversation. Each connection begins with the whole of it. */
export function streamConversation(
    connection: SharedConnection,
    conversationId: string,
    signal: AbortSignal,
    onFrame: (frame: Frame) => void
): Promise<void> {
    const path = `/api/assistant/stream?conversationId=${encodeURIComponent(conversationId)}`
    return readEvents(connection, path, signal, text => {
        const frame = parseConversationFrame(text)
        if (frame !== null) onFrame(frame)
    })
}

/**
 * Follow one shared conversation from a durable cursor over the server's
 * event stream. The session cookie travels as a header, as every other
 * mobile read does. The caller closes the stream through `signal`; a dropped
 * stream is a normal end and polling remains the fallback.
 */
export async function streamSharedEvents({
    connection,
    conversationId,
    cursor,
    signal,
    onTurn,
    onAlive,
}: {
    readonly connection: SharedConnection
    readonly conversationId: string
    readonly cursor: number
    readonly signal: AbortSignal
    readonly onTurn: (event: SharedTurnEvent) => void
    readonly onAlive?: () => void
}): Promise<void> {
    await readEvents(
        connection,
        `/api/assistant/shared/conversations/${encodeURIComponent(
            conversationId
        )}/events?cursor=${cursor}`,
        signal,
        frame => {
            onAlive?.()
            const event = parseSharedEventFrame(frame)
            if (event !== null) onTurn(event)
        }
    )
}

const RETRY_MS = [1_000, 3_000, 10_000, 30_000]

/**
 * Follows what the server says about the bots, across the drops of a phone's network: of one
 * conversation, or of all of them. `onOpen` tells that what was missed has to be read again.
 */
export function followBots(
    connection: SharedConnection,
    botId: string | null,
    handlers: {
        readonly onEvent: (event: string, data: unknown) => void
        readonly onOpen: () => void
        /** Not after one blip, which says nothing yet. */
        readonly onLost?: () => void
    }
): () => void {
    const path =
        botId === null
            ? '/api/assistant/stream?scope=workspace'
            : `/api/assistant/dots/${encodeURIComponent(botId)}/stream`
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let failures = 0
    const follow = async () => {
        let heard = false
        await readEvents(connection, path, abort.signal, frame => {
            if (!heard) {
                heard = true
                failures = 0
                // The lists still ask by themselves: this is the first to know the network is back.
                reachability.report(true)
                handlers.onOpen()
            }
            const read = readServerEvent(frame)
            if (read !== null) handlers.onEvent(read.event, read.data)
        }).catch(() => undefined)
        if (abort.signal.aborted) return
        if (failures > 0) handlers.onLost?.()
        timer = setTimeout(() => void follow(), RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)])
    }
    void follow()
    return () => {
        abort.abort()
        clearTimeout(timer)
    }
}
