import { randomUUID } from 'node:crypto'

import WebSocket from 'ws'

import type { BrowserStreamTarget } from './browser'

const defaultAttachTimeoutMs = 15_000
const defaultViewerAckTimeoutMs = 3_000
const maxViewersPerSession = 4

export class BrowserStreamError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly code?: string
    ) {
        super(message)
    }
}

export interface BrowserStreamViewerHandle {
    readonly viewerId: string
    readonly sessionKey: string
    readonly userId: string
    readonly projectId: string
    readonly profile: string
    clientId: string
    leaseToken?: string
    /** Frames sent and not acknowledged yet, oldest first. */
    inFlight: number[]
    /** A newer frame was passed over while the viewer had no room: it goes out with the next ack. */
    behind: boolean
    ackTimer: ReturnType<typeof setTimeout> | null
    reauthTimer: ReturnType<typeof setInterval> | null
    inputTokens: number
    lastRefillAt: number
    /** When the person's access was last confirmed for a message. */
    authorizedAt: number
    droppedFrames: number
    droppedInputs: number
    /** Input still being checked: what came after it waits, so a release never passes its press. */
    pendingInput: Promise<void> | null
    readonly reauthorize?: () => Promise<boolean>
    readonly bufferedAmount?: () => number
    readonly sendText: (text: string) => void
    readonly sendBinary: (data: Uint8Array) => void
    readonly close: (code?: number, reason?: string) => void
}

interface StreamSession {
    readonly key: string
    readonly target: BrowserStreamTarget
    locale: string | null
    socket: WebSocket | null
    connecting: Promise<void> | null
    readonly viewers: Map<string, BrowserStreamViewerHandle>
    lastState: Record<string, unknown> | null
    lastFramePacket: Uint8Array | null
    lastFrameMeta: Record<string, unknown> | null
    pendingMeta: Record<string, unknown> | null
    readonly pendingAnchors: Set<string>
    attachSettle: {
        readonly resolve: () => void
        readonly reject: (error: BrowserStreamError) => void
    } | null
    closed: boolean
}

export type BrowserStreamTargetResolver = (
    projectId: string,
    profile: string,
    actorUserId?: string
) => Promise<BrowserStreamTarget>

function sidecarUrl(origin: string): string {
    const url = new URL(origin)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.pathname = `${url.pathname.replace(/\/$/, '')}/stream`
    url.search = ''
    url.hash = ''
    return url.toString()
}

/** Reads the four byte little-endian sequence prefix of one frame packet. */
export function readFrameSequence(packet: Uint8Array): number | null {
    if (packet.byteLength < 4) return null
    return new DataView(packet.buffer, packet.byteOffset, 4).getUint32(0, true)
}

/** One queue status frame: `Starting the browser, position 2` comes from here. */
export interface BrowserQueueMessage {
    readonly state: 'ready' | 'queued' | 'busy' | 'cancelled'
    readonly position: number
    readonly waiting: number
    readonly maxWaitMs: number
    readonly waitMsRemaining: number
    readonly ticket?: string
}

/**
 * The stream's queue frame (SPEC-022 PR 5). The panel shows
 * `Starting the browser, position N` from `position`, offers Cancel while
 * `state` is `queued`, and shows `The browser is busy on this server` on
 * `busy`. A `ready` frame means the session is starting now.
 */
export function browserQueueMessage(queue: BrowserQueueMessage): string {
    return JSON.stringify({
        type: 'queue',
        state: queue.state,
        position: queue.position,
        waiting: queue.waiting,
        maxWaitMs: queue.maxWaitMs,
        waitMsRemaining: queue.waitMsRemaining,
        ...(queue.ticket === undefined ? {} : { ticket: queue.ticket }),
    })
}

export function createBrowserStreamHubs(
    resolveTarget: BrowserStreamTargetResolver,
    options: {
        readonly attachTimeoutMs?: number
        readonly viewerAckTimeoutMs?: number
        readonly reauthorizeIntervalMs?: number
        readonly inputRatePerSecond?: number
        readonly inputBurst?: number
        readonly maxBufferedBytes?: number
        readonly probeSubmit?: (
            projectId: string,
            profile: string,
            input: Record<string, unknown>
        ) => Promise<{ readonly wouldSubmit?: unknown }>
        readonly onStudioSubmit?: (
            userId: string,
            projectId: string,
            profile: string,
            pageUrl: string | null
        ) => void | Promise<void>
        readonly webSocketFactory?: (url: string, token: string) => WebSocket
    } = {}
) {
    const attachTimeoutMs = options.attachTimeoutMs ?? defaultAttachTimeoutMs
    const viewerAckTimeoutMs = options.viewerAckTimeoutMs ?? defaultViewerAckTimeoutMs
    const reauthorizeIntervalMs = options.reauthorizeIntervalMs ?? 30_000
    const inputRatePerSecond = options.inputRatePerSecond ?? 240
    const inputBurst = options.inputBurst ?? 240
    const maxBufferedBytes = options.maxBufferedBytes ?? 1_000_000
    const sessions = new Map<string, StreamSession>()

    function openSidecarSocket(target: BrowserStreamTarget): WebSocket {
        if (options.webSocketFactory)
            return options.webSocketFactory(sidecarUrl(target.origin), target.token)
        return new WebSocket(sidecarUrl(target.origin), {
            headers: { authorization: `Bearer ${target.token}` },
        })
    }

    // With one frame at a time, a person 80 ms away sees 12 frames a second whatever the browser
    // paints. Two fill the trip; more would only queue on a slow connection and add delay.
    const framesInFlight = 2

    function sendViewerError(viewer: BrowserStreamViewerHandle, code: string, message: string) {
        viewer.sendText(JSON.stringify({ type: 'error', code, message }))
    }

    function clearViewerAckTimer(viewer: BrowserStreamViewerHandle) {
        if (viewer.ackTimer) {
            clearTimeout(viewer.ackTimer)
            viewer.ackTimer = null
        }
    }

    function armViewerAckTimer(
        session: StreamSession,
        viewer: BrowserStreamViewerHandle,
        seq: number
    ) {
        clearViewerAckTimer(viewer)
        viewer.ackTimer = setTimeout(() => {
            viewer.ackTimer = null
            if (session.closed || !viewer.inFlight.includes(seq)) return
            // The acknowledgement was lost. Release the credit and resend
            // the newest frame so this viewer resynchronizes at once.
            viewer.inFlight = []
            if (session.lastFramePacket && session.lastFrameMeta) {
                sendFrameToViewer(session, viewer, session.lastFramePacket, session.lastFrameMeta)
            }
        }, viewerAckTimeoutMs)
        viewer.ackTimer.unref?.()
    }

    function sendFrameToViewer(
        session: StreamSession,
        viewer: BrowserStreamViewerHandle,
        packet: Uint8Array,
        meta: Record<string, unknown>
    ) {
        if ((viewer.bufferedAmount?.() ?? 0) > maxBufferedBytes) {
            viewer.droppedFrames++
            viewer.behind = true
            return
        }
        const seq = readFrameSequence(packet)
        // Credit before delivery, so an ack raised synchronously by the
        // transport callback is matched instead of lost.
        viewer.behind = false
        if (seq !== null) {
            viewer.inFlight.push(seq)
            if (viewer.inFlight.length === 1) armViewerAckTimer(session, viewer, seq)
        }
        viewer.sendText(JSON.stringify(meta))
        viewer.sendBinary(packet)
    }

    function fanOutFrame(session: StreamSession, packet: Uint8Array) {
        const meta = session.pendingMeta ?? {
            type: 'frame',
            seq: readFrameSequence(packet),
            kind: 'screencast',
        }
        session.pendingMeta = null
        session.lastFramePacket = packet
        session.lastFrameMeta = meta
        for (const viewer of session.viewers.values()) {
            if (viewer.inFlight.length >= framesInFlight) {
                viewer.droppedFrames++
                viewer.behind = true
                continue
            }
            sendFrameToViewer(session, viewer, packet, meta)
        }
    }

    function failSession(
        session: StreamSession,
        code: string,
        message: string,
        closeViewers: boolean
    ) {
        if (session.attachSettle) {
            const settle = session.attachSettle
            session.attachSettle = null
            settle.reject(new BrowserStreamError(503, message, code))
        }
        for (const viewer of session.viewers.values()) {
            sendViewerError(viewer, code, message)
            if (closeViewers) viewer.close(1011, 'stream disconnected')
        }
    }

    function teardownSession(session: StreamSession) {
        session.closed = true
        if (sessions.get(session.key) === session) sessions.delete(session.key)
        for (const viewer of session.viewers.values()) {
            clearViewerAckTimer(viewer)
            if (viewer.reauthTimer) {
                clearInterval(viewer.reauthTimer)
                viewer.reauthTimer = null
            }
        }
        session.viewers.clear()
        const socket = session.socket
        session.socket = null
        session.connecting = null
        if (socket && socket.readyState === WebSocket.OPEN) socket.close(1000, 'done')
        else if (socket && socket.readyState === WebSocket.CONNECTING) socket.terminate()
    }

    function handleSidecarText(session: StreamSession, text: string) {
        let message: Record<string, unknown>
        try {
            const parsed: unknown = JSON.parse(text)
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return
            message = parsed as Record<string, unknown>
        } catch {
            return
        }
        const type = message.type
        if (type === 'frame') {
            session.pendingMeta = message
            return
        }
        if (type === 'state') {
            session.lastState = message
            if (session.attachSettle) {
                const settle = session.attachSettle
                session.attachSettle = null
                settle.resolve()
            }
            const payload = JSON.stringify(message)
            for (const viewer of session.viewers.values()) viewer.sendText(payload)
            if (session.pendingAnchors.size > 0 && options.onStudioSubmit) {
                const anchoredIds = [...session.pendingAnchors]
                session.pendingAnchors.clear()
                const pageUrl = typeof message.url === 'string' ? message.url : null
                for (const anchoredId of anchoredIds) {
                    const anchoredViewer = session.viewers.get(anchoredId)
                    if (!anchoredViewer) continue
                    try {
                        void Promise.resolve(
                            options.onStudioSubmit(
                                anchoredViewer.userId,
                                anchoredViewer.projectId,
                                anchoredViewer.profile,
                                pageUrl
                            )
                        ).catch(() => {})
                    } catch {
                        // Anchoring is best effort, like the command path.
                    }
                }
            }
            return
        }
        if (type === 'action' || type === 'popup' || type === 'notice') {
            // Agent activity for every watcher: pointer target and caption
            // material only, never page text. Popup and notice packets
            // carry addresses and a message code only (SPEC-022); the
            // sidecar already stripped anything else, so forward as sent.
            const payload = JSON.stringify(message)
            for (const viewer of session.viewers.values()) viewer.sendText(payload)
            return
        }
        if (type === 'control') {
            const targetId = typeof message.for === 'string' ? message.for : null
            const viewer = targetId ? session.viewers.get(targetId) : undefined
            if (!viewer) return
            const leaseToken =
                typeof message.leaseToken === 'string' ? message.leaseToken : undefined
            if (leaseToken) viewer.leaseToken = leaseToken
            viewer.sendText(
                JSON.stringify({
                    type: 'control',
                    ...(leaseToken ? { leaseToken } : {}),
                    ...(message.control !== undefined ? { control: message.control } : {}),
                })
            )
            return
        }
        if (type === 'error') {
            const code = typeof message.code === 'string' ? message.code : 'STREAM_ERROR'
            const errorMessage =
                typeof message.message === 'string' ? message.message : 'The browser is unavailable'
            if (session.attachSettle) {
                const settle = session.attachSettle
                session.attachSettle = null
                settle.reject(new BrowserStreamError(503, errorMessage, code))
                return
            }
            const targetId = typeof message.for === 'string' ? message.for : null
            const viewer = targetId ? session.viewers.get(targetId) : undefined
            if (viewer) {
                sendViewerError(viewer, code, errorMessage)
                return
            }
            for (const candidate of session.viewers.values()) {
                sendViewerError(candidate, code, errorMessage)
            }
            return
        }
        if (type === 'closed') {
            failSession(session, 'STREAM_CLOSED', 'The browser page closed', true)
        }
    }

    function wireSidecarSocket(session: StreamSession, socket: WebSocket) {
        socket.on('message', (data: WebSocket.RawData, isBinary: boolean) => {
            if (session.closed) return
            if (isBinary) {
                const packet =
                    data instanceof Buffer
                        ? new Uint8Array(data)
                        : new Uint8Array(data as ArrayBuffer)
                if (packet.byteLength < 4) return
                fanOutFrame(session, packet)
                const seq = readFrameSequence(packet)
                if (seq !== null && socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: 'ack', seq }))
                }
                return
            }
            handleSidecarText(session, data.toString())
        })
        socket.on('close', () => {
            if (session.closed || session.socket !== socket) return
            session.socket = null
            session.connecting = null
            if (sessions.get(session.key) === session) sessions.delete(session.key)
            failSession(session, 'STREAM_DISCONNECTED', 'Live view disconnected', true)
            session.closed = true
            for (const viewer of session.viewers.values()) clearViewerAckTimer(viewer)
            session.viewers.clear()
        })
        socket.on('error', () => {
            // The close handler reports the failure to viewers.
        })
    }

    async function connectSession(session: StreamSession): Promise<void> {
        if (session.socket && session.socket.readyState === WebSocket.OPEN) return
        if (session.connecting) return session.connecting
        session.connecting = (async () => {
            const socket = openSidecarSocket(session.target)
            session.socket = socket
            wireSidecarSocket(session, socket)
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => {
                    session.attachSettle = null
                    reject(
                        new BrowserStreamError(
                            503,
                            'The browser is unavailable',
                            'STREAM_UNAVAILABLE'
                        )
                    )
                }, attachTimeoutMs)
                timer.unref?.()
                session.attachSettle = {
                    resolve: () => {
                        clearTimeout(timer)
                        resolve()
                    },
                    reject: error => {
                        clearTimeout(timer)
                        reject(error)
                    },
                }
                socket.once('open', () => {
                    socket.send(
                        JSON.stringify({
                            type: 'attach',
                            id: session.target.archiveId,
                            profileKey: session.target.profileKey,
                            ownerId: session.target.ownerId,
                            ...(session.locale ? { locale: session.locale } : {}),
                            ...(session.target.timeZone
                                ? { timeZone: session.target.timeZone }
                                : {}),
                        })
                    )
                })
                socket.once('error', () => {
                    if (session.attachSettle) {
                        const settle = session.attachSettle
                        session.attachSettle = null
                        settle.reject(
                            new BrowserStreamError(
                                503,
                                'The browser is unavailable',
                                'STREAM_UNAVAILABLE'
                            )
                        )
                    }
                })
            })
        })().finally(() => {
            session.connecting = null
        })
        return session.connecting
    }

    async function join(input: {
        readonly projectId: string
        readonly actorUserId?: string
        readonly profile: string
        /** Studio locale of the viewer (`fr` or `fr-FR`); the sidecar validates it again. */
        readonly locale?: string
        readonly reauthorize?: () => Promise<boolean>
        readonly bufferedAmount?: () => number
        readonly sendText: (text: string) => void
        readonly sendBinary: (data: Uint8Array) => void
        readonly close: (code?: number, reason?: string) => void
    }): Promise<BrowserStreamViewerHandle> {
        const target = await resolveTarget(input.projectId, input.profile, input.actorUserId)
        const key = target.archiveId
        const viewerLocale =
            typeof input.locale === 'string' && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(input.locale)
                ? input.locale
                : null
        let session = sessions.get(key)
        if (session && session.viewers.size >= maxViewersPerSession) {
            throw new BrowserStreamError(503, 'Too many viewers for this browser', 'VIEWERS_FULL')
        }
        if (!session) {
            session = {
                key,
                target,
                locale: viewerLocale,
                socket: null,
                connecting: null,
                viewers: new Map(),
                lastState: null,
                lastFramePacket: null,
                lastFrameMeta: null,
                pendingMeta: null,
                pendingAnchors: new Set(),
                attachSettle: null,
                closed: false,
            }
            sessions.set(key, session)
        } else if (viewerLocale && viewerLocale !== session.locale) {
            // A later viewer with another Studio locale re-presents the
            // shared page in that language (SPEC-022 presentation).
            session.locale = viewerLocale
            if (session.socket && session.socket.readyState === WebSocket.OPEN) {
                session.socket.send(
                    JSON.stringify({
                        type: 'presentation',
                        locale: viewerLocale,
                        ...(session.target.timeZone ? { timeZone: session.target.timeZone } : {}),
                    })
                )
            }
        }
        const viewer: BrowserStreamViewerHandle = {
            viewerId: randomUUID(),
            sessionKey: key,
            userId: input.actorUserId ?? '',
            projectId: input.projectId,
            profile: input.profile,
            clientId: '',
            inFlight: [],
            behind: false,
            ackTimer: null,
            reauthTimer: null,
            inputTokens: inputBurst,
            lastRefillAt: Date.now(),
            authorizedAt: 0,
            droppedFrames: 0,
            droppedInputs: 0,
            pendingInput: null,
            reauthorize: input.reauthorize,
            bufferedAmount: input.bufferedAmount,
            sendText: input.sendText,
            sendBinary: input.sendBinary,
            close: input.close,
        }
        viewer.clientId = `viewer-${viewer.viewerId}`
        session.viewers.set(viewer.viewerId, viewer)
        try {
            await connectSession(session)
            if (session.closed) {
                throw new BrowserStreamError(
                    503,
                    'The browser is unavailable',
                    'STREAM_UNAVAILABLE'
                )
            }
        } catch (error) {
            session.viewers.delete(viewer.viewerId)
            if (session.viewers.size === 0) teardownSession(session)
            if (error instanceof BrowserStreamError) throw error
            throw new BrowserStreamError(503, 'The browser is unavailable', 'STREAM_UNAVAILABLE')
        }
        if (session.lastFramePacket && session.lastFrameMeta) {
            sendFrameToViewer(session, viewer, session.lastFramePacket, session.lastFrameMeta)
        }
        if (session.lastState) {
            viewer.sendText(JSON.stringify(session.lastState))
        }
        if (viewer.reauthorize) {
            viewer.reauthTimer = setInterval(() => {
                void viewer
                    .reauthorize?.()
                    .then(authorized => {
                        if (!authorized) revokeViewer(viewer)
                    })
                    .catch(() => revokeViewer(viewer))
            }, reauthorizeIntervalMs)
            viewer.reauthTimer.unref?.()
        }
        return viewer
    }

    function revokeViewer(viewer: BrowserStreamViewerHandle) {
        const session = sessions.get(viewer.sessionKey)
        if (!session || !session.viewers.has(viewer.viewerId)) return
        sendViewerError(viewer, 'UNAUTHORIZED', 'Live view access ended')
        viewer.close(1008, 'unauthorized')
        leave(viewer)
    }

    function leave(viewer: BrowserStreamViewerHandle) {
        clearViewerAckTimer(viewer)
        if (viewer.reauthTimer) {
            clearInterval(viewer.reauthTimer)
            viewer.reauthTimer = null
        }
        viewer.inFlight = []
        const session = sessions.get(viewer.sessionKey)
        if (!session || !session.viewers.has(viewer.viewerId)) return
        session.viewers.delete(viewer.viewerId)
        if (viewer.leaseToken && session.socket && session.socket.readyState === WebSocket.OPEN) {
            session.socket.send(
                JSON.stringify({
                    type: 'detach',
                    clientId: viewer.clientId,
                    leaseToken: viewer.leaseToken,
                })
            )
        }
        if (session.viewers.size === 0) teardownSession(session)
    }

    const forwardable = new Set([
        'pointer',
        'wheel',
        'key',
        'insert-text',
        'navigate',
        'history',
        'reload',
        'stop',
        'resize',
        'visibility',
        'take',
        'release',
        'heartbeat',
        'resume',
    ])

    const inputAuthorizationMs = 1_000
    const inputTypes = new Set(['pointer', 'wheel', 'key', 'insert-text'])

    function probeInputFor(message: Record<string, unknown>): Record<string, unknown> | null {
        if (
            message.type === 'pointer' &&
            message.event === 'mousePressed' &&
            (message.button === undefined || message.button === 'left') &&
            typeof message.x === 'number' &&
            typeof message.y === 'number'
        ) {
            return { x: message.x, y: message.y }
        }
        if (message.type === 'key' && message.phase !== 'up' && message.key === 'Enter') {
            return { key: 'Enter' }
        }
        if (
            message.type === 'insert-text' &&
            typeof message.text === 'string' &&
            message.text.includes('\n')
        ) {
            return { key: 'Enter' }
        }
        return null
    }

    async function handleViewerMessage(viewer: BrowserStreamViewerHandle, raw: unknown) {
        const session = sessions.get(viewer.sessionKey)
        if (!session || session.closed || !session.viewers.has(viewer.viewerId)) return
        let message: Record<string, unknown>
        if (typeof raw === 'string') {
            try {
                const parsed: unknown = JSON.parse(raw)
                if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
                    sendViewerError(viewer, 'INVALID_INPUT', 'Invalid message')
                    return
                }
                message = parsed as Record<string, unknown>
            } catch {
                sendViewerError(viewer, 'INVALID_INPUT', 'Invalid message')
                return
            }
        } else if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
            message = raw as Record<string, unknown>
        } else {
            sendViewerError(viewer, 'INVALID_INPUT', 'Invalid message')
            return
        }

        if (message.type === 'ack') {
            const seq = message.seq
            const position = typeof seq === 'number' ? viewer.inFlight.indexOf(seq) : -1
            if (position === -1) return
            // The connection keeps order, so a frame received stands for those before it.
            viewer.inFlight.splice(0, position + 1)
            clearViewerAckTimer(viewer)
            const oldest = viewer.inFlight[0]
            if (oldest !== undefined) armViewerAckTimer(session, viewer, oldest)
            if (viewer.behind && session.lastFramePacket && session.lastFrameMeta) {
                sendFrameToViewer(session, viewer, session.lastFramePacket, session.lastFrameMeta)
            }
            return
        }
        if (typeof message.type !== 'string' || !forwardable.has(message.type)) {
            sendViewerError(viewer, 'INVALID_INPUT', 'Invalid message')
            return
        }
        if (!inputTypes.has(message.type)) return forwardMessage(session, viewer, message)
        const before = viewer.pendingInput
        const input = before
            ? before.then(() => forwardMessage(session, viewer, message))
            : forwardMessage(session, viewer, message)
        const settled = input.catch(() => {})
        viewer.pendingInput = settled
        void settled.then(() => {
            if (viewer.pendingInput === settled) viewer.pendingInput = null
        })
        return input
    }

    async function forwardMessage(
        session: StreamSession,
        viewer: BrowserStreamViewerHandle,
        message: Record<string, unknown>
    ) {
        if (session.closed || !session.viewers.has(viewer.viewerId)) return
        if (!session.socket || session.socket.readyState !== WebSocket.OPEN) {
            sendViewerError(viewer, 'STREAM_DISCONNECTED', 'Live view disconnected')
            return
        }
        // Authorization is rechecked on every state-changing message, not
        // only at upgrade: a removed editor keeps neither frames nor input.
        // A pointer that moves sends a hundred messages a second, so input rides on the last
        // check for a second; taking, navigating and the rest are checked every time.
        const checkIsFresh =
            inputTypes.has(String(message.type)) &&
            Date.now() - viewer.authorizedAt < inputAuthorizationMs
        if (viewer.reauthorize && !checkIsFresh) {
            let authorized = false
            try {
                authorized = await viewer.reauthorize()
            } catch {
                authorized = false
            }
            if (!authorized) {
                revokeViewer(viewer)
                return
            }
            if (!session.viewers.has(viewer.viewerId)) return
            viewer.authorizedAt = Date.now()
        }
        if (inputTypes.has(String(message.type))) {
            const refillAt = Date.now()
            viewer.inputTokens = Math.min(
                inputBurst,
                viewer.inputTokens + ((refillAt - viewer.lastRefillAt) / 1000) * inputRatePerSecond
            )
            viewer.lastRefillAt = refillAt
            if (viewer.inputTokens < 1) {
                viewer.droppedInputs++
                return
            }
            viewer.inputTokens--
        }
        const probeInput = probeInputFor(message)
        if (probeInput && options.probeSubmit) {
            try {
                const probe = await options.probeSubmit(viewer.projectId, viewer.profile, {
                    ...probeInput,
                    clientId: viewer.clientId,
                    ...(viewer.leaseToken ? { leaseToken: viewer.leaseToken } : {}),
                })
                if (probe?.wouldSubmit === true) {
                    session.pendingAnchors.add(viewer.viewerId)
                }
            } catch {
                // The probe is best effort, exactly as on the command path.
            }
        }
        const forwarded: Record<string, unknown> = { ...message, for: viewer.viewerId }
        forwarded.clientId = viewer.clientId
        if (message.type === 'take' || message.type === 'resume') {
            delete forwarded.leaseToken
        } else if (viewer.leaseToken) {
            forwarded.leaseToken = viewer.leaseToken
        } else {
            delete forwarded.leaseToken
        }
        session.socket.send(JSON.stringify(forwarded))
    }

    return {
        join,
        leave,
        handleViewerMessage,
        viewerCount(sessionKey: string): number {
            return sessions.get(sessionKey)?.viewers.size ?? 0
        },
        sessionCount(): number {
            return sessions.size
        },
        closeAll() {
            for (const session of sessions.values()) teardownSession(session)
            sessions.clear()
        },
    }
}

export type BrowserStreamHubs = ReturnType<typeof createBrowserStreamHubs>
