import { fetch as expoFetch } from 'expo/fetch'

import type { SharedConnection } from './api'
import {
    parseSharedEventFrame,
    takeSharedEventFrames,
    type SharedTurnEvent,
} from './assistant-events'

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
    const headers: Record<string, string> = { accept: 'text/event-stream' }
    if (connection.credentials.kind === 'cookie') {
        headers.cookie = connection.credentials.cookie
    } else {
        headers.authorization = `Bearer ${connection.credentials.token}`
    }
    const response = await expoFetch(
        `${connection.serverUrl}/api/assistant/shared/conversations/${encodeURIComponent(
            conversationId
        )}/events?cursor=${cursor}`,
        { headers, signal }
    )
    if (!response.ok || response.body === null) {
        throw new Error(`shared events refused (${response.status})`)
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done || signal.aborted) return
            if (value !== undefined) {
                buffer += decoder.decode(value, { stream: true })
                const { frames, rest } = takeSharedEventFrames(buffer)
                buffer = rest
                for (const frame of frames) {
                    onAlive?.()
                    const event = parseSharedEventFrame(frame)
                    if (event !== null) onTurn(event)
                }
            }
        }
    } finally {
        try {
            await reader.cancel()
        } catch {
            // A closed stream is the normal end of a read.
        }
    }
}
