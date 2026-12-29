import { projectRealtimeEventSubject } from '@postdot/core'
import { fetch as expoFetch } from 'expo/fetch'

import type { MobileCredentials } from './api'
import { takeSharedEventFrames } from './assistant-events'

/** The server writes at least a heartbeat every 15 seconds; past this the line is dead. */
const SILENCE_MS = 45_000
const FIRST_RETRY_MS = 2_000
const LAST_RETRY_MS = 60_000

/** Every list that shows posts, whichever of their fields changed. */
const POST_KEYS = [
    'publications',
    'home',
    'calendar:',
    'post-publications:',
    'publication-pin:',
    'platform-review:',
    'post-comments:',
    'first-comment:',
    'approval-requests',
    'recent-published',
    'performance:',
    'inbox',
    'trash',
    'ideas',
] as const

/**
 * What to read again after an event, as the ends of query keys; the empty one
 * is everything of the project. Null when the event changes nothing shown.
 */
export function staleKeysAfter(frame: string): readonly string[] | null {
    const lines = frame.split('\n')
    const event = lines.find(line => line.startsWith('event: '))?.slice(7)
    if (event === undefined) return null
    if (event !== 'project.update') return event === 'project.draft-changed' ? null : ['']
    const data = lines.find(line => line.startsWith('data: '))?.slice(6)
    let type: unknown
    try {
        type = (JSON.parse(data ?? 'null') as { readonly type?: unknown } | null)?.type
    } catch {
        return null
    }
    if (typeof type !== 'string') return null
    switch (projectRealtimeEventSubject(type)) {
        case null:
            return null
        case 'post':
        case 'publication':
        case 'publication_first_comment':
        case 'post_comment':
        case 'publication_reply':
            return POST_KEYS
        default:
            return ['']
    }
}

async function read(
    url: string,
    cookie: string,
    signal: AbortSignal,
    onFrame: (frame: string) => void
): Promise<void> {
    const response = await expoFetch(url, {
        headers: { accept: 'text/event-stream', cookie },
        signal,
    })
    if (!response.ok || response.body === null) {
        throw new Error(`project events refused (${response.status})`)
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const alive = () => {
        clearTimeout(watchdog)
        watchdog = setTimeout(() => void reader.cancel().catch(() => undefined), SILENCE_MS)
    }
    try {
        alive()
        for (;;) {
            const { done, value } = await reader.read()
            if (done || signal.aborted) return
            alive()
            const taken = takeSharedEventFrames(buffer + decoder.decode(value, { stream: true }))
            buffer = taken.rest
            taken.frames.forEach(onFrame)
        }
    } finally {
        clearTimeout(watchdog)
        await reader.cancel().catch(() => undefined)
    }
}

/**
 * Follows a project while the app is in front and says what became old. The
 * server gives this stream to a signed-in person only, so with an API key the
 * app keeps asking on its own schedule. Returns how to stop.
 */
export function followProject({
    serverUrl,
    credentials,
    projectId,
    onStale,
}: {
    readonly serverUrl: string
    readonly credentials: MobileCredentials
    readonly projectId: string
    readonly onStale: (keys: readonly string[]) => void
}): () => void {
    if (credentials.kind !== 'cookie') return () => undefined
    const { cookie } = credentials
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let delay = FIRST_RETRY_MS
    let missed = false
    const url = `${serverUrl}/api/projects/${encodeURIComponent(projectId)}/events`

    const connect = async () => {
        try {
            await read(url, cookie, signal, frame => {
                delay = FIRST_RETRY_MS
                // The first word after a cut: what happened meanwhile was not heard.
                const keys = missed ? [''] : staleKeysAfter(frame)
                missed = false
                if (keys !== null) onStale(keys)
            })
        } catch {
            // Refused or cut: the wait below grows, and the lists still ask by themselves.
        }
        if (signal.aborted) return
        missed = true
        timer = setTimeout(() => void connect(), delay)
        delay = Math.min(delay * 2, LAST_RETRY_MS)
    }
    void connect()
    return () => {
        clearTimeout(timer)
        controller.abort()
    }
}
