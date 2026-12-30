import type { Frame } from '@postdot/core/assistant-conversation'

/**
 * The pure half of the shared-conversation event stream: frame splitting and
 * turn-event parsing, kept free of React Native imports so it can be tested
 * on its own.
 */

/** One committed turn state change, as `/events` streams it. */
export interface SharedTurnEvent {
    readonly sequence: number
    readonly position: number
    readonly status: string
}

/**
 * Parse one server-sent event frame. Comments (`: heartbeat`) and frames of
 * another event name are ignored; a malformed payload is dropped rather than
 * breaking the stream.
 */
export function parseSharedEventFrame(frame: string): SharedTurnEvent | null {
    let event = ''
    const data: string[] = []
    for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).trim())
    }
    if (event !== 'turn' || data.length === 0) return null
    try {
        const parsed = JSON.parse(data.join('\n')) as unknown
        if (typeof parsed !== 'object' || parsed === null) return null
        const record = parsed as Record<string, unknown>
        if (
            typeof record.sequence !== 'number' ||
            typeof record.position !== 'number' ||
            typeof record.status !== 'string'
        )
            return null
        return { sequence: record.sequence, position: record.position, status: record.status }
    } catch {
        return null
    }
}

/** Parse one frame of a private conversation. Heartbeats and anything unreadable are nothing. */
export function parseConversationFrame(frame: string): Frame | null {
    const lines = frame.split('\n')
    if (!lines.some(line => line.trim() === 'event: frame')) return null
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trim())
    try {
        const parsed = JSON.parse(data.join('\n')) as unknown
        return typeof parsed === 'object' && parsed !== null ? (parsed as Frame) : null
    } catch {
        return null
    }
}

/** One frame as it is: what it is called, and what it carries. Null for a comment or a cut one. */
export function readServerEvent(
    frame: string
): { readonly event: string; readonly data: unknown } | null {
    let event = ''
    const data: string[] = []
    for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).trim())
    }
    if (event === '') return null
    try {
        return { event, data: data.length === 0 ? null : (JSON.parse(data.join('\n')) as unknown) }
    } catch {
        return null
    }
}

/** Split a streaming text buffer into complete frames, keeping the tail. */
export function takeSharedEventFrames(buffer: string): {
    readonly frames: readonly string[]
    readonly rest: string
} {
    const frames: string[] = []
    let rest = buffer
    let boundary = rest.indexOf('\n\n')
    while (boundary !== -1) {
        frames.push(rest.slice(0, boundary))
        rest = rest.slice(boundary + 2)
        boundary = rest.indexOf('\n\n')
    }
    return { frames, rest }
}
