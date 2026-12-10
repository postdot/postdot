// Screencast streaming for one browser profile at a time.
//
// The hub owns at most one CDP screencast per profile. Chromium sends one
// frame and waits for Page.screencastFrameAck, so holding that ack until the
// API consumer acknowledges is the flow control: a slow consumer gets fewer
// frames instead of a growing backlog. If the acknowledgement never arrives,
// a timeout acknowledges anyway so one lost message cannot stall the session
// forever. Frame bytes stay in memory only and never reach logs or errors.
import { ControlConflictError } from './control.mjs'

export const defaultAckTimeoutMs = 2_000
export const defaultSettleMs = 350
export const defaultStillEchoWindowMs = 1_000

const hex64 = /^[a-f0-9]{64}$/
const identifierPattern = /^[A-Za-z0-9_:-]{1,128}$/
const mouseEvents = new Set(['mousePressed', 'mouseReleased', 'mouseMoved'])

export class StreamInputError extends Error {
    constructor(message, code = 'INVALID_INPUT') {
        super(message)
        this.code = code
        this.status = 400
    }
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value))
}

function finiteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new StreamInputError(`Invalid ${label}`)
    }
    return value
}

/**
 * Derives the Chromium viewport and the screencast capture box from a panel
 * resize. On desktop and tablet widths the viewport follows the panel CSS
 * size, clamped to 800 to 1600 px wide. Below 768 px the viewport stays at
 * the fixed 1280x800 so the agent sees the same page at every panel size,
 * while the capture box still follows the small panel.
 */
export function computeStreamGeometry(input = {}) {
    const width = finiteNumber(input.width, 'panel width')
    const height = finiteNumber(input.height, 'panel height')
    if (width <= 0 || width > 10_000 || height <= 0 || height > 10_000) {
        throw new StreamInputError('Invalid panel size')
    }
    const dprInput = input.dpr === undefined ? 1 : finiteNumber(input.dpr, 'device pixel ratio')
    const deviceScaleFactor = clamp(dprInput, 1, 2)
    const qualityInput =
        input.quality === undefined ? 62 : finiteNumber(input.quality, 'frame quality')
    const quality = Math.round(clamp(qualityInput, 20, 90))
    const smallPanel = width < 768
    const viewportWidth = smallPanel ? 1280 : Math.round(clamp(width, 800, 1600))
    const viewportHeight = smallPanel ? 800 : Math.round(clamp(height, 320, 1200))
    const captureWidth = Math.round(clamp(Math.round(width * deviceScaleFactor), 320, 1600))
    const captureHeight = Math.round(clamp(Math.round(height * deviceScaleFactor), 240, 1200))
    return {
        viewportWidth,
        viewportHeight,
        captureWidth,
        captureHeight,
        deviceScaleFactor,
        quality,
    }
}

export function defaultGeometry() {
    return computeStreamGeometry({ width: 1280, height: 800, dpr: 1, quality: 62 })
}

async function defaultOpenCdpSession(page) {
    if (typeof page?.context !== 'function') {
        throw new Error('Streaming is unavailable for this page')
    }
    return page.context().newCDPSession(page)
}

function encodeFramePacket(seq, bytes) {
    const packet = Buffer.alloc(4 + bytes.length)
    packet.writeUInt32LE(seq >>> 0, 0)
    bytes.copy(packet, 4)
    return packet
}

function boundedText(value, limit, label) {
    if (typeof value !== 'string' || value.length > limit) {
        throw new StreamInputError(`Invalid ${label}`)
    }
    return value
}

function coordinate(value, label) {
    const number = finiteNumber(value, label)
    if (number < 0 || number > 2000) throw new StreamInputError(`Invalid ${label}`)
    return number
}

/** Shared CDP history step used by the stream and the command surface. */
export async function navigateHistoryDirection(cdp, direction) {
    const history = await cdp.send('Page.getNavigationHistory')
    const entries = Array.isArray(history?.entries) ? history.entries : []
    const currentIndex = typeof history?.currentIndex === 'number' ? history.currentIndex : -1
    const targetIndex = direction === 'back' ? currentIndex - 1 : currentIndex + 1
    const target = entries[targetIndex]
    if (!target || typeof target.id !== 'number') {
        throw new StreamInputError('No page in history in that direction', 'NO_HISTORY')
    }
    await cdp.send('Page.navigateToHistoryEntry', {
        entryId: target.id,
        transitionType: 'auto',
    })
    return target
}

export function createStreamHub(options = {}) {
    const profiles = options.profiles
    const control = options.control
    if (!profiles || !control) throw new Error('Stream hub needs profiles and control')
    const now = options.now ?? Date.now
    const openCdpSession = options.openCdpSession ?? defaultOpenCdpSession
    const ackTimeoutMs = options.ackTimeoutMs ?? defaultAckTimeoutMs
    const settleMs = options.settleMs ?? defaultSettleMs
    const stillEchoWindowMs = options.stillEchoWindowMs ?? defaultStillEchoWindowMs

    const sessions = new Map()
    const socketSessions = new Map()

    function sendText(socket, payload) {
        if (socket && socket.readyState === 1) {
            socket.send(JSON.stringify(payload))
        }
    }

    function sendError(socket, error, replyTo) {
        const conflict = error instanceof ControlConflictError
        const inputError = error instanceof StreamInputError
        sendText(socket, {
            type: 'error',
            ...(replyTo !== undefined ? { for: replyTo } : {}),
            code: conflict
                ? (error.code ?? 'CONTROL_CONFLICT')
                : inputError
                  ? error.code
                  : 'STREAM_ERROR',
            message:
                conflict || inputError
                    ? error.message
                    : 'The browser could not complete this action',
        })
    }

    function sessionState(session, caller = {}) {
        return {
            type: 'state',
            control: control.describe(session.id, caller),
            url: session.pageUrl,
            origin: session.pageOrigin,
            security: session.pageSecurity,
            viewport: {
                width: session.geometry.viewportWidth,
                height: session.geometry.viewportHeight,
            },
            capture: {
                width: session.geometry.captureWidth,
                height: session.geometry.captureHeight,
                quality: session.geometry.quality,
            },
        }
    }

    function refreshPageInfo(session) {
        try {
            const raw = session.page?.url?.() ?? ''
            const parsed = new URL(raw)
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                session.pageUrl = parsed.href
                session.pageOrigin = parsed.origin
                session.pageSecurity = parsed.protocol === 'https:' ? 'https' : 'http'
            } else {
                session.pageUrl = parsed.href
                session.pageOrigin =
                    parsed.origin && parsed.origin !== 'null'
                        ? parsed.origin
                        : `${parsed.protocol}${parsed.pathname}`
                session.pageSecurity = 'other'
            }
        } catch {
            session.pageUrl = 'about:blank'
            session.pageOrigin = 'about:blank'
            session.pageSecurity = 'other'
        }
    }

    function broadcastState(session) {
        refreshPageInfo(session)
        session.lastEpoch = control.describe(session.id, {}).epoch
        if (session.socket) sendText(session.socket, sessionState(session))
    }

    function touch(session) {
        if (session.profile) session.profile.lastUsed = now()
    }

    function ackCdpFrame(session, pending) {
        if (!pending) return
        session.cdp
            ?.send('Page.screencastFrameAck', { sessionId: pending.cdpSessionId })
            .catch(() => {})
    }

    function clearPending(session, ack) {
        const pending = session.pending
        if (!pending) return
        session.pending = null
        if (pending.timer) clearTimeout(pending.timer)
        if (ack) ackCdpFrame(session, pending)
    }

    function deliverFrame(session, frame) {
        session.lastFrame = frame
        const socket = session.socket
        if (!socket || socket.readyState !== 1) return
        sendText(socket, {
            type: 'frame',
            seq: frame.seq,
            kind: frame.kind,
            width: frame.width,
            height: frame.height,
        })
        socket.send(encodeFramePacket(frame.seq, frame.bytes))
    }

    function scheduleSettle(session) {
        if (session.settleTimer) clearTimeout(session.settleTimer)
        session.settleTimer = setTimeout(() => {
            session.settleTimer = null
            void maybeSendStill(session)
        }, settleMs)
        session.settleTimer.unref?.()
    }

    async function maybeSendStill(session) {
        if (session.closed || !session.socket || session.stillSent) return
        if (session.pending) {
            scheduleSettle(session)
            return
        }
        try {
            const shot = await session.cdp.send('Page.captureScreenshot', {
                format: 'jpeg',
                quality: 90,
                captureBeyondViewport: false,
            })
            if (session.closed || !shot?.data) return
            const bytes = Buffer.from(shot.data, 'base64')
            session.stillSent = true
            session.lastStillAt = now()
            deliverFrame(session, {
                seq: ++session.seq,
                kind: 'still',
                width: Math.round(
                    session.geometry.viewportWidth * session.geometry.deviceScaleFactor
                ),
                height: Math.round(
                    session.geometry.viewportHeight * session.geometry.deviceScaleFactor
                ),
                bytes,
            })
        } catch {
            // A failed still is not fatal: the next screencast frame wins.
        }
    }

    function onScreencastFrame(session, event) {
        if (session.closed || !event?.data) return
        if (session.pending) clearPending(session, true)
        const bytes = Buffer.from(event.data, 'base64')
        const frame = {
            seq: ++session.seq,
            kind: 'screencast',
            width:
                typeof event.metadata?.deviceWidth === 'number'
                    ? event.metadata.deviceWidth
                    : session.geometry.captureWidth,
            height:
                typeof event.metadata?.deviceHeight === 'number'
                    ? event.metadata.deviceHeight
                    : session.geometry.captureHeight,
            bytes,
        }
        // Capturing a still makes the compositor emit one more screencast
        // frame. A frame arriving right after our still is that echo: keep
        // stillSent set so the echo does not trigger another still. Genuine
        // activity after the echo window resets the flag as usual.
        const echoesStill =
            session.stillSent &&
            session.lastStillAt !== null &&
            now() - session.lastStillAt < stillEchoWindowMs
        if (!echoesStill) session.stillSent = false
        scheduleSettle(session)
        touch(session)
        const socket = session.socket
        if (!socket || socket.readyState !== 1) {
            ackCdpFrame(session, { cdpSessionId: event.sessionId })
            session.lastFrame = frame
            return
        }
        deliverFrame(session, frame)
        const pending = { seq: frame.seq, cdpSessionId: event.sessionId, timer: null }
        pending.timer = setTimeout(() => {
            if (session.pending === pending) {
                session.pending = null
                ackCdpFrame(session, pending)
            }
        }, ackTimeoutMs)
        pending.timer.unref?.()
        session.pending = pending
    }

    async function startScreencast(session) {
        await session.cdp.send('Page.startScreencast', {
            format: 'jpeg',
            quality: session.geometry.quality,
            maxWidth: session.geometry.captureWidth,
            maxHeight: session.geometry.captureHeight,
            everyNthFrame: 1,
            maxFramesInFlight: 1,
        })
    }

    function restartScreencast(session) {
        // Resizes can arrive faster than a restart completes; serialize so
        // stop and start pairs never interleave across generations.
        const run = session.restartChain.then(async () => {
            if (session.closed) return
            clearPending(session, false)
            await session.cdp.send('Page.stopScreencast').catch(() => {})
            await startScreencast(session)
        })
        session.restartChain = run.catch(() => {})
        return run
    }

    function teardownSession(session) {
        if (session.closed) return
        session.closed = true
        clearPending(session, false)
        if (session.settleTimer) clearTimeout(session.settleTimer)
        if (session.touchTimer) clearInterval(session.touchTimer)
        session.cdp?.send('Page.stopScreencast').catch(() => {})
        const detached = session.cdp?.detach?.()
        detached?.catch?.(() => {})
        if (sessions.get(session.id) === session) sessions.delete(session.id)
        if (session.socket && socketSessions.get(session.socket) === session) {
            socketSessions.delete(session.socket)
        }
    }

    async function ensureSession(socket, message) {
        const { id, profileKey, ownerId } = message
        if (typeof id !== 'string' || !hex64.test(id)) {
            throw new StreamInputError('Invalid browser session')
        }
        if (typeof profileKey !== 'string' || !hex64.test(profileKey)) {
            throw new StreamInputError('Invalid browser session')
        }
        if (ownerId !== undefined && (typeof ownerId !== 'string' || !hex64.test(ownerId))) {
            throw new StreamInputError('Invalid browser session owner')
        }
        const existing = sessions.get(id)
        if (existing && !existing.closed) {
            if (existing.socket && existing.socket !== socket && existing.socket.readyState === 1) {
                existing.socket.close(1000, 'replaced')
            }
            existing.socket = socket
            socketSessions.set(socket, existing)
            touch(existing)
            if (existing.lastFrame) deliverFrame(existing, existing.lastFrame)
            sendText(socket, sessionState(existing))
            return existing
        }

        const session = {
            id,
            socket,
            profile: null,
            page: null,
            cdp: null,
            seq: 0,
            lastFrame: null,
            pending: null,
            settleTimer: null,
            touchTimer: null,
            stillSent: false,
            lastStillAt: null,
            restartChain: Promise.resolve(),
            geometry: defaultGeometry(),
            pageUrl: 'about:blank',
            pageOrigin: 'about:blank',
            pageSecurity: 'other',
            lastEpoch: 0,
            closed: false,
        }
        sessions.set(id, session)
        socketSessions.set(socket, session)
        try {
            await profiles.run(
                id,
                Buffer.from(profileKey, 'hex'),
                async profile => {
                    session.profile = profile
                    const page = await profile.getPage()
                    session.page = page
                    session.cdp = await openCdpSession(page)
                },
                { ownerId, mutates: false, checkpoint: false }
            )
        } catch (error) {
            teardownSession(session)
            throw error
        }

        session.cdp.on('Page.screencastFrame', event => onScreencastFrame(session, event))
        if (typeof session.cdp.on === 'function') {
            session.cdp.on('disconnected', () => {
                const wasReplaced = session.socket && socketSessions.get(session.socket) !== session
                if (!wasReplaced) teardownSession(session)
            })
        }
        session.page?.once?.('close', () => {
            if (session.closed) return
            const socketToClose = session.socket
            teardownSession(session)
            if (socketToClose) {
                sendText(socketToClose, { type: 'closed', reason: 'page_closed' })
                socketToClose.close(1001, 'page closed')
            }
        })
        session.touchTimer = setInterval(() => {
            if (session.closed) return
            touch(session)
            const epoch = control.describe(session.id, {}).epoch
            if (epoch !== session.lastEpoch) broadcastState(session)
        }, 5_000)
        session.touchTimer.unref?.()

        try {
            await startScreencast(session)
        } catch (error) {
            teardownSession(session)
            throw error
        }
        refreshPageInfo(session)
        session.lastEpoch = control.describe(session.id, {}).epoch
        sendText(socket, sessionState(session))
        return session
    }

    function callerFrom(message) {
        const clientId = message.clientId
        const leaseToken = message.leaseToken
        if (
            clientId !== undefined &&
            (typeof clientId !== 'string' || !identifierPattern.test(clientId))
        ) {
            throw new StreamInputError('Invalid Studio tab session')
        }
        if (
            leaseToken !== undefined &&
            (typeof leaseToken !== 'string' || !/^[a-f0-9]{16,128}$/.test(leaseToken))
        ) {
            throw new StreamInputError('Invalid takeover lease token')
        }
        return { clientId, leaseToken }
    }

    async function handlePointer(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        const eventType = mouseEvents.has(message.event) ? message.event : null
        if (!eventType) throw new StreamInputError('Invalid pointer event')
        const x = coordinate(message.x, 'pointer x')
        const y = coordinate(message.y, 'pointer y')
        const button =
            message.button === undefined
                ? 'none'
                : boundedText(message.button, 32, 'pointer button')
        if (!['none', 'left', 'middle', 'right'].includes(button)) {
            throw new StreamInputError('Invalid pointer button')
        }
        await session.cdp.send('Input.dispatchMouseEvent', {
            type: eventType,
            x,
            y,
            button,
            buttons:
                message.buttons === undefined
                    ? 0
                    : finiteNumber(message.buttons, 'pointer buttons'),
            clickCount:
                message.clickCount === undefined
                    ? eventType === 'mouseMoved'
                        ? 0
                        : 1
                    : finiteNumber(message.clickCount, 'pointer click count'),
            modifiers:
                message.modifiers === undefined
                    ? 0
                    : finiteNumber(message.modifiers, 'key modifiers'),
        })
        touch(session)
    }

    async function handleWheel(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        const deltaX = finiteNumber(message.deltaX, 'wheel x')
        const deltaY = finiteNumber(message.deltaY, 'wheel y')
        if (Math.abs(deltaX) > 2000 || Math.abs(deltaY) > 2000) {
            throw new StreamInputError('Invalid wheel distance')
        }
        await session.cdp.send('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: coordinate(message.x ?? 0, 'pointer x'),
            y: coordinate(message.y ?? 0, 'pointer y'),
            deltaX,
            deltaY,
        })
        touch(session)
    }

    async function handleKey(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        const key = boundedText(message.key, 80, 'key')
        const phase = message.phase === undefined ? 'down' : message.phase
        if (phase !== 'down' && phase !== 'up') throw new StreamInputError('Invalid key phase')
        const code = message.code === undefined ? '' : boundedText(message.code, 80, 'key code')
        const modifiers =
            message.modifiers === undefined ? 0 : finiteNumber(message.modifiers, 'key modifiers')
        if (phase === 'up') {
            await session.cdp.send('Input.dispatchKeyEvent', {
                type: 'keyUp',
                key,
                code,
                modifiers,
            })
        } else {
            await session.cdp.send('Input.dispatchKeyEvent', {
                type: 'keyDown',
                key,
                code,
                modifiers,
            })
            if (typeof message.text === 'string' && message.text.length === 1) {
                await session.cdp.send('Input.dispatchKeyEvent', {
                    type: 'char',
                    key: message.text,
                    text: message.text,
                    modifiers,
                })
            } else if (typeof message.text === 'string' && message.text.length > 1) {
                await session.cdp.send('Input.insertText', { text: message.text.slice(0, 20_000) })
            }
        }
        touch(session)
    }

    async function handleInsertText(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        const textValue = boundedText(message.text, 20_000, 'text')
        await session.cdp.send('Input.insertText', { text: textValue })
        touch(session)
    }

    async function handleNavigate(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        const rawUrl = boundedText(message.url, 4000, 'address')
        let url
        try {
            url = new URL(rawUrl)
        } catch {
            throw new StreamInputError('Use an HTTP or HTTPS address without credentials')
        }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            throw new StreamInputError('Use an HTTP or HTTPS address without credentials')
        }
        const result = await session.cdp.send('Page.navigate', { url: url.href })
        if (result?.errorText) {
            throw new StreamInputError('The page could not be loaded', 'NAVIGATION_FAILED')
        }
        touch(session)
        broadcastState(session)
    }

    async function handleHistory(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        if (message.direction !== 'back' && message.direction !== 'forward') {
            throw new StreamInputError('Invalid history direction')
        }
        try {
            await navigateHistoryDirection(session.cdp, message.direction)
        } catch (error) {
            if (error instanceof StreamInputError) throw error
            throw new StreamInputError(
                'The browser could not complete this action',
                'HISTORY_FAILED'
            )
        }
        touch(session)
        broadcastState(session)
    }

    async function handleReload(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        await session.cdp.send('Page.reload', { ignoreCache: false })
        touch(session)
        broadcastState(session)
    }

    async function handleStop(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        await session.cdp.send('Page.stopLoading')
        touch(session)
    }

    async function handleResize(session, message) {
        const geometry = computeStreamGeometry(message)
        if (
            geometry.viewportWidth !== session.geometry.viewportWidth ||
            geometry.viewportHeight !== session.geometry.viewportHeight ||
            geometry.deviceScaleFactor !== session.geometry.deviceScaleFactor
        ) {
            await session.cdp.send('Emulation.setDeviceMetricsOverride', {
                width: geometry.viewportWidth,
                height: geometry.viewportHeight,
                deviceScaleFactor: geometry.deviceScaleFactor,
                mobile: false,
            })
        }
        const captureChanged =
            geometry.captureWidth !== session.geometry.captureWidth ||
            geometry.captureHeight !== session.geometry.captureHeight ||
            geometry.quality !== session.geometry.quality
        session.geometry = geometry
        control.resize(session.id)
        if (captureChanged) await restartScreencast(session)
        touch(session)
        broadcastState(session)
    }

    async function handleMessage(socket, raw) {
        let message
        try {
            message = JSON.parse(raw.toString())
        } catch {
            sendError(socket, new StreamInputError('Invalid request'))
            return
        }
        if (typeof message !== 'object' || message === null || Array.isArray(message)) {
            sendError(socket, new StreamInputError('Invalid request'))
            return
        }
        const replyTo = message.for
        try {
            if (message.type === 'attach') {
                await ensureSession(socket, message)
                return
            }
            const session = socketSessions.get(socket)
            if (!session || session.closed) {
                throw new StreamInputError('Attach to the browser stream first', 'NOT_ATTACHED')
            }
            switch (message.type) {
                case 'ack': {
                    const seq = finiteNumber(message.seq, 'frame sequence')
                    if (session.pending && session.pending.seq === seq) {
                        clearPending(session, true)
                    }
                    return
                }
                case 'resize':
                    await handleResize(session, message)
                    return
                case 'pointer':
                    await handlePointer(session, message)
                    return
                case 'wheel':
                    await handleWheel(session, message)
                    return
                case 'key':
                    await handleKey(session, message)
                    return
                case 'insert-text':
                    await handleInsertText(session, message)
                    return
                case 'navigate':
                    await handleNavigate(session, message)
                    return
                case 'history':
                    await handleHistory(session, message)
                    return
                case 'reload':
                    await handleReload(session, message)
                    return
                case 'stop':
                    await handleStop(session, message)
                    return
                case 'take': {
                    const caller = callerFrom(message)
                    const taken = control.take(session.id, caller)
                    sendText(socket, {
                        type: 'control',
                        ...(replyTo !== undefined ? { for: replyTo } : {}),
                        leaseToken: taken.leaseToken,
                        control: taken.control,
                    })
                    broadcastState(session)
                    return
                }
                case 'release': {
                    control.release(session.id, callerFrom(message))
                    broadcastState(session)
                    return
                }
                case 'heartbeat': {
                    const beat = control.heartbeat(session.id, callerFrom(message))
                    sendText(socket, {
                        type: 'control',
                        ...(replyTo !== undefined ? { for: replyTo } : {}),
                        control: beat.control,
                    })
                    return
                }
                case 'resume': {
                    const caller = callerFrom(message)
                    control.resume(session.id, { clientId: caller.clientId })
                    broadcastState(session)
                    return
                }
                case 'detach': {
                    const caller = callerFrom(message)
                    const state = control.describe(session.id, caller)
                    if (state.ownedByCaller && caller.clientId) {
                        control.release(session.id, caller)
                        broadcastState(session)
                    }
                    return
                }
                default:
                    throw new StreamInputError('Unknown stream message')
            }
        } catch (error) {
            sendError(socket, error, replyTo)
        }
    }

    function detachSocket(socket) {
        const session = socketSessions.get(socket)
        socketSessions.delete(socket)
        if (!session) return
        if (session.socket === socket) session.socket = null
        teardownSession(session)
    }

    function closeAll() {
        for (const session of [...sessions.values()]) teardownSession(session)
        sessions.clear()
        socketSessions.clear()
    }

    return {
        handleMessage,
        detachSocket,
        closeAll,
        get sessionCount() {
            return sessions.size
        },
    }
}
