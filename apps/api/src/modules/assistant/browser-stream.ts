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
    clientId: string
    leaseToken?: string
    inFlightSeq: number | null
    ackTimer: ReturnType<typeof setTimeout> | null
    droppedFrames: number
    readonly sendText: (text: string) => void
    readonly sendBinary: (data: Uint8Array) => void
    readonly close: (code?: number, reason?: string) => void
}

interface StreamSession {
    readonly key: string
    readonly target: BrowserStreamTarget
    socket: WebSocket | null
    connecting: Promise<void> | null
    readonly viewers: Map<string, BrowserStreamViewerHandle>
    lastState: Record<string, unknown> | null
    lastFramePacket: Uint8Array | null
    lastFrameMeta: Record<string, unknown> | null
    pendingMeta: Record<string, unknown> | null
    attachSettle: {
        readonly resolve: () => void
        readonly reject: (error: BrowserStreamError) => void
    } | null
    closed: boolean
}

export type BrowserStreamTargetResolver = (
    userId: string,
    profile: string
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

export function createBrowserStreamHubs(
    resolveTarget: BrowserStreamTargetResolver,
    options: {
        readonly attachTimeoutMs?: number
        readonly viewerAckTimeoutMs?: number
        readonly webSocketFactory?: (url: string, token: string) => WebSocket
    } = {}
) {
    const attachTimeoutMs = options.attachTimeoutMs ?? defaultAttachTimeoutMs
    const viewerAckTimeoutMs = options.viewerAckTimeoutMs ?? defaultViewerAckTimeoutMs
    const sessions = new Map<string, StreamSession>()

    function openSidecarSocket(target: BrowserStreamTarget): WebSocket {
        if (options.webSocketFactory)
            return options.webSocketFactory(sidecarUrl(target.origin), target.token)
        return new WebSocket(sidecarUrl(target.origin), {
            headers: { authorization: `Bearer ${target.token}` },
        })
    }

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
            if (session.closed || viewer.inFlightSeq !== seq) return
            // The acknowledgement was lost. Release the credit and resend
            // the newest frame so this viewer resynchronizes at once.
            viewer.inFlightSeq = null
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
        viewer.sendText(JSON.stringify(meta))
        viewer.sendBinary(packet)
        const seq = readFrameSequence(packet)
        viewer.inFlightSeq = seq
        if (seq !== null) armViewerAckTimer(session, viewer, seq)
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
            if (viewer.inFlightSeq !== null) {
                viewer.droppedFrames++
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
        for (const viewer of session.viewers.values()) clearViewerAckTimer(viewer)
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
        readonly userId: string
        readonly profile: string
        readonly sendText: (text: string) => void
        readonly sendBinary: (data: Uint8Array) => void
        readonly close: (code?: number, reason?: string) => void
    }): Promise<BrowserStreamViewerHandle> {
        const target = await resolveTarget(input.userId, input.profile)
        const key = target.archiveId
        let session = sessions.get(key)
        if (session && session.viewers.size >= maxViewersPerSession) {
            throw new BrowserStreamError(503, 'Too many viewers for this browser', 'VIEWERS_FULL')
        }
        if (!session) {
            session = {
                key,
                target,
                socket: null,
                connecting: null,
                viewers: new Map(),
                lastState: null,
                lastFramePacket: null,
                lastFrameMeta: null,
                pendingMeta: null,
                attachSettle: null,
                closed: false,
            }
            sessions.set(key, session)
        }
        const viewer: BrowserStreamViewerHandle = {
            viewerId: randomUUID(),
            sessionKey: key,
            clientId: '',
            inFlightSeq: null,
            ackTimer: null,
            droppedFrames: 0,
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
        return viewer
    }

    function leave(viewer: BrowserStreamViewerHandle) {
        clearViewerAckTimer(viewer)
        viewer.inFlightSeq = null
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
        'take',
        'release',
        'heartbeat',
        'resume',
    ])

    function handleViewerMessage(viewer: BrowserStreamViewerHandle, raw: unknown) {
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
            if (typeof seq === 'number' && viewer.inFlightSeq === seq) {
                viewer.inFlightSeq = null
                clearViewerAckTimer(viewer)
            }
            return
        }
        if (typeof message.type !== 'string' || !forwardable.has(message.type)) {
            sendViewerError(viewer, 'INVALID_INPUT', 'Invalid message')
            return
        }
        if (!session.socket || session.socket.readyState !== WebSocket.OPEN) {
            sendViewerError(viewer, 'STREAM_DISCONNECTED', 'Live view disconnected')
            return
        }
        const forwarded: Record<string, unknown> = { ...message, for: viewer.viewerId }
        if (message.type !== 'resize' && message.type !== 'resume') {
            forwarded.clientId = viewer.clientId
            if (viewer.leaseToken) forwarded.leaseToken = viewer.leaseToken
            else delete forwarded.leaseToken
            if (message.type === 'take') delete forwarded.leaseToken
        } else if (message.type === 'resume') {
            forwarded.clientId = viewer.clientId
            delete forwarded.leaseToken
        } else {
            delete forwarded.clientId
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
