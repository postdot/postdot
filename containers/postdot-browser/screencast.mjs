// Screencast streaming for one browser profile at a time.
//
// The hub owns at most one CDP screencast per profile. Chromium sends one
// frame and waits for Page.screencastFrameAck, so holding that ack until the
// API consumer acknowledges is the flow control: a slow consumer gets fewer
// frames instead of a growing backlog. If the acknowledgement never arrives,
// a timeout acknowledges anyway so one lost message cannot stall the session
// forever. Frame bytes stay in memory only and never reach logs or errors.
import { createHash } from 'node:crypto'

import { ControlConflictError } from './control.mjs'
import { logError, logInfo, sessionRef } from './log.mjs'
import {
    acceptLanguageForLocale,
    applyBrowserPresentation,
    normalizeBrowserLocale,
    normalizeBrowserTimeZone,
} from './profiles.mjs'

export const defaultAckTimeoutMs = 2_000
export const defaultSettleMs = 350
// The stream carries the page at the size it believes it has, the still at the panel's own
// density. A page at rest that changes now and then, for a caret that blinks or a letter typed,
// is shown by another still: going through a coarser frame and back made all its text flicker.
// More changes than this within the window, or a scroll, is motion, which the stream shows.
export const stillChangesMax = 3
export const stillChangesWindowMs = 300
const heldStillMs = 20
// Longer than half a blink of a caret. A page that goes back and forth between pictures the viewer
// has already seen is shown again only once it stays on one: the caret stands still, for free.
const steadyMs = 700
const scrollMotionMs = 500
// A caret has two pictures. A few more cover a small control that comes and goes.
const keptStills = 4
export const resizeCoalesceMs = 150
export const resizeMinIntervalMs = 500
// Moving frames are capped at 30 fps by arrival time (SPEC-022): faster
// delivery only burns encode and bandwidth a small host does not have.
export const minFrameIntervalMs = 33
// A CDP wheel event scrolls instantly (one repaint), so one person wheel
// step shows as one settled frame. Slicing the delta into timed steps lets
// the compositor repaint each step, so scrolling reads as motion at the
// frame cadence. Rapid wheels coalesce into the pending delta instead of
// queueing events. Pages with custom wheel handling see one event per
// slice (at most 200 px each), so slices stay few and large. The pending
// backlog is capped at two slices and dropped past a latency budget, and
// every slice re-asserts the lease: a release or takeover stops the drain
// instead of scrolling on somebody else's behalf.
export const defaultWheelSliceMs = 33
export const wheelMaxSlicePx = 200
export const wheelMaxPendingPx = 400
export const defaultWheelSendTimeoutMs = 2000
export const wheelLatencyBudgetMs = 250
// Frames are dropped (never queued) once the socket carries more than
// this unsent: a stalled panel otherwise turns the hub into an
// unbounded sender buffer while the ack timeout keeps Chromium
// producing frames (issue #394).
export const defaultMaxSocketBufferedBytes = 8 * 1024 * 1024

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
 * resize. On desktop and tablet the viewport follows the pane, clamped to
 * 800 to 1600 px wide and 600 to 1000 px high, whatever the pane width.
 * On the phone surface (`mobile: true`) the viewport follows the screen
 * like a real mobile browser (the pane CSS size), and the hub applies
 * mobile emulation with touch events, so pages that follow the screen
 * render their mobile layout at native scale. The user agent stays the
 * browser's own. The capture box is the
 * viewport at the server-chosen scale, capped at 1600x1200 device pixels,
 * so raster is never upscaled from a smaller pane.
 */
export function computeStreamGeometry(input = {}) {
    const width = finiteNumber(input.width, 'panel width')
    const height = finiteNumber(input.height, 'panel height')
    if (width <= 0 || width > 10_000 || height <= 0 || height > 10_000) {
        throw new StreamInputError('Invalid panel size')
    }
    const dprInput = input.dpr === undefined ? 1 : finiteNumber(input.dpr, 'device pixel ratio')
    const mobile = input.mobile === true

    const viewportWidth = mobile ? Math.round(width) : Math.round(clamp(width, 800, 1600))
    const viewportHeight = mobile ? Math.round(height) : Math.round(clamp(height, 600, 1000))
    // The server picks the scale: the panel dpr, capped so device pixels
    // stay within the 1600x1200 frame caps, or 1200x1600 for a phone held upright.
    const upright = mobile && viewportHeight > viewportWidth
    const [widest, tallest] = upright ? [1200, 1600] : [1600, 1200]
    const deviceScaleFactor = clamp(
        Math.min(dprInput, widest / viewportWidth, tallest / viewportHeight),
        1,
        2
    )
    const captureWidth = Math.round(
        clamp(Math.round(viewportWidth * deviceScaleFactor), 320, widest)
    )
    const captureHeight = Math.round(
        clamp(Math.round(viewportHeight * deviceScaleFactor), 240, tallest)
    )
    // Moving frames use the spec quality 62; the settled still stays at
    // 90 so reading text stays crisp.
    const qualityInput =
        input.quality === undefined ? 62 : finiteNumber(input.quality, 'frame quality')
    const quality = Math.round(clamp(qualityInput, 20, 90))
    return {
        viewportWidth,
        viewportHeight,
        captureWidth,
        captureHeight,
        deviceScaleFactor,
        quality,
        mobile,
    }
}

export function defaultGeometry() {
    return computeStreamGeometry({ width: 1280, height: 800, dpr: 1 })
}

const typingKinds = new Set([
    'text',
    'password',
    'email',
    'url',
    'tel',
    'number',
    'search',
    'multiline',
])
// A page often moves the focus a moment after the touch that asked for it.
const typingSettleMs = 300

/** Runs in the page: what kind of text the focused field takes, never what is in it. */
function describeTypingField() {
    let element = document.activeElement
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
    if (!element || element === document.body) return null
    if (element.tagName === 'IFRAME' || element.tagName === 'FRAME') return 'frame'
    if (element.isContentEditable) return 'multiline'
    if (element.disabled || element.readOnly) return null
    if (element.tagName === 'TEXTAREA') return 'multiline'
    if (element.tagName !== 'INPUT') return null
    const type = element.type
    if (['email', 'url', 'tel', 'number', 'search', 'password'].includes(type)) return type
    if (type !== 'text') return null
    const hint = element.inputMode
    if (hint === 'numeric' || hint === 'decimal') return 'number'
    return ['email', 'url', 'tel', 'search'].includes(hint) ? hint : 'text'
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

// ERR_ABORTED means a newer navigation superseded this one; the newer load
// proceeds, so reporting a failure would stick a stale could-not-start
// banner over a page that loads fine.
function isSupersededNavigation(result) {
    return typeof result?.errorText === 'string' && result.errorText.includes('ERR_ABORTED')
}

function coordinate(value, label) {
    const number = finiteNumber(value, label)
    if (number < 0 || number > 2000) throw new StreamInputError(`Invalid ${label}`)
    return number
}

/** Shared CDP history step used by the stream and the command surface. */
const virtualKeyCodes = {
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    NumpadEnter: 13,
    Escape: 27,
    Space: 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Delete: 46,
}

// Single-character keys take their virtual code from the character the
// person produced, not from the physical `code`: on layouts that label
// the same physical key with a different letter, Chromium acts on the
// virtual code. Named keys (Enter, arrows, paging) have no
// single character to derive from, so they resolve through `code` first
// and `key` second. Numpad digits are the one carve-out: the character
// is a digit either way, but only the code says it came from the pad.
export function virtualKeyCodeFor(code, key) {
    const numpadDigit = /^Numpad([0-9])$/.exec(code ?? '')?.[1]
    if (numpadDigit !== undefined) return 96 + Number(numpadDigit)
    if (key?.length === 1) {
        if (key === ' ') return 32
        const upper = key.toUpperCase()
        if (upper >= 'A' && upper <= 'Z') return upper.charCodeAt(0)
        if (key >= '0' && key <= '9') return key.charCodeAt(0)
        return undefined
    }
    if (code && virtualKeyCodes[code] !== undefined) return virtualKeyCodes[code]
    if (key && virtualKeyCodes[key] !== undefined) return virtualKeyCodes[key]
    const letter = /^Key([A-Z])$/.exec(code ?? '')?.[1]
    if (letter) return letter.charCodeAt(0)
    const digit = /^Digit([0-9])$/.exec(code ?? '')?.[1]
    if (digit) return digit.charCodeAt(0)
    return undefined
}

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
    const wheelSliceMs = options.wheelSliceMs ?? defaultWheelSliceMs
    const wheelSendTimeoutMs = options.wheelSendTimeoutMs ?? defaultWheelSendTimeoutMs
    const maxSocketBufferedBytes = options.maxSocketBufferedBytes ?? defaultMaxSocketBufferedBytes
    const onTake = options.onTake

    const sessions = new Map()
    const socketSessions = new Map()

    // Rejected stream messages can arrive in a flood; log the first, count
    // the rest, and report the count with the next line after the window.
    let lastStreamErrorLogAt = 0
    let suppressedStreamErrors = 0
    function logStreamError(sessionId, code) {
        const at = now()
        if (lastStreamErrorLogAt && at - lastStreamErrorLogAt < 60_000) {
            suppressedStreamErrors++
            return
        }
        const fields = { session: sessionRef(sessionId), code }
        if (suppressedStreamErrors) fields.suppressed = suppressedStreamErrors
        suppressedStreamErrors = 0
        lastStreamErrorLogAt = at
        logError('browser.stream.error', fields)
    }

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
            title: session.pageTitle,
            loading: session.loading,
            canBack: session.canBack,
            canForward: session.canForward,
            viewport: {
                width: session.geometry.viewportWidth,
                height: session.geometry.viewportHeight,
            },
            capture: {
                width: session.geometry.captureWidth,
                height: session.geometry.captureHeight,
                quality: session.adaptiveQuality,
            },
            // The favicon rides along as a data URL fetched inside the
            // page, so the person's browser never requests the site.
            ...(session.faviconDataUrl ? { favicon: session.faviconDataUrl } : {}),
            // A phone opens its keyboard when the page waits for text, and only then.
            ...(session.geometry.mobile ? { typing: session.typing ?? null } : {}),
        }
    }

    async function readTypingField(page) {
        const found = await page?.evaluate?.(describeTypingField)
        if (found !== 'frame') return typingKinds.has(found) ? found : null
        for (const frame of page.frames?.() ?? []) {
            if (frame === page.mainFrame?.()) continue
            const inside = await frame.evaluate(describeTypingField).catch(() => null)
            if (typingKinds.has(inside)) return inside
        }
        return null
    }

    async function refreshTyping(session) {
        const page = session.page
        const found = await readTypingField(page).catch(() => null)
        if (session.closed || session.page !== page || session.typing === found) return
        session.typing = found
        broadcastState(session)
    }

    /** Only for a phone: a computer has its keyboard at hand. */
    function refreshTypingSoon(session, atOnce = false) {
        if (session.closed || !session.geometry.mobile) return
        if (atOnce) void refreshTyping(session)
        if (session.typingTimer) clearTimeout(session.typingTimer)
        session.typingTimer = setTimeout(() => {
            session.typingTimer = null
            void refreshTyping(session)
        }, typingSettleMs)
        session.typingTimer.unref?.()
    }

    function setSessionUrl(session, raw) {
        try {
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

    function refreshPageInfo(session) {
        setSessionUrl(session, session.page?.url?.() ?? '')
    }

    function broadcastState(session) {
        refreshPageInfo(session)
        session.lastEpoch = control.describe(session.id, {}).epoch
        if (session.socket) sendText(session.socket, sessionState(session))
    }

    // Navigation events push the new address, from the event url itself,
    // instead of waiting for a command or the periodic touch to refresh
    // metadata. A chatty SPA can fire dozens of within-document events in
    // one burst, so pushes coalesce: a 150 ms debounce collapses the
    // burst, repeats of the last pushed url+loading pair are dropped,
    // and the flush awaits the metadata read so the first pushed state
    // already carries the new history depth instead of flickering
    // Back/Forward availability a beat later.
    const NAV_DEBOUNCE_MS = 150

    function isBlankAddress(rawUrl) {
        return rawUrl === '' || rawUrl === 'about:blank' || rawUrl.startsWith('data:')
    }

    function pushNavigationState(session, rawUrl) {
        if (session.closed) return
        // Blank and data: documents keep the last known address. A fresh
        // tab's about:blank commit must not blank the bar, and a data:
        // document has no address worth showing. Navigating there through
        // a command still shows it, via the command-driven refresh.
        if (!isBlankAddress(rawUrl)) setSessionUrl(session, rawUrl)
        refreshTypingSoon(session)
        session.navPending = { key: `${session.pageUrl}|${session.loading}` }
        if (session.navTimer) clearTimeout(session.navTimer)
        session.navTimer = setTimeout(() => {
            session.navTimer = null
            void flushNavigationState(session)
        }, NAV_DEBOUNCE_MS)
        session.navTimer.unref?.()
    }

    // Flushes serialize: a second flush waits for the first instead of
    // overlapping it, so suppressMetaBroadcast is never cleared early
    // and states reach the client in navigation order.
    async function flushNavigationState(session) {
        if (session.closed) return
        if (session.navFlushPromise) {
            await session.navFlushPromise.catch(() => {})
            return flushNavigationState(session)
        }
        let releaseFlush = () => {}
        session.navFlushPromise = new Promise(resolve => {
            releaseFlush = resolve
        })
        try {
            await flushNavigationStateInner(session)
        } finally {
            session.navFlushPromise = null
            releaseFlush()
        }
    }

    async function flushNavigationStateInner(session) {
        if (session.closed || !session.navPending) return
        const { key } = session.navPending
        session.navPending = null
        if (key === session.lastPushedNavKey) return
        // The metadata refresh would broadcast on its own change; hold
        // that back so the flush below is the one state the client sees.
        session.suppressMetaBroadcast = true
        try {
            await refreshSessionMeta(session).catch(() => {})
            // A newer navigation landed during the refresh: fold it in
            // and refresh again, so this flush never sends the values
            // from before that navigation (stale Back/Forward depth).
            while (session.navPending && !session.closed) {
                session.navPending = null
                await refreshSessionMeta(session).catch(() => {})
            }
        } finally {
            session.suppressMetaBroadcast = false
        }
        if (session.closed) return
        session.lastPushedNavKey = `${session.pageUrl}|${session.loading}`
        session.lastEpoch = control.describe(session.id, {}).epoch
        if (session.socket) sendText(session.socket, sessionState(session))
    }

    // History depth and the page title ride along with the next state. Both
    // are best effort CDP reads; a failure keeps the last known values.
    // One refresh runs at a time per session: callers arriving mid-flight
    // queue a single follow-up instead of stacking parallel CDP reads.
    // The returned promise settles only after that follow-up has run, so
    // awaiters (the navigation flush) never read values the in-flight
    // run applied before the newer navigation landed.
    async function refreshSessionMeta(session) {
        if (session.closed || !session.cdp) return false
        if (session.metaRefreshInFlight) {
            session.metaRefreshQueued = true
            return (session.metaRefreshTail ?? Promise.resolve(false)).then(() =>
                refreshSessionMeta(session)
            )
        }
        session.metaRefreshInFlight = true
        const run = (async () => {
            let changed = await refreshSessionMetaInner(session)
            while (session.metaRefreshQueued && !session.closed) {
                session.metaRefreshQueued = false
                changed = (await refreshSessionMetaInner(session)) || changed
            }
            return changed
        })()
        session.metaRefreshTail = run.catch(() => false)
        try {
            return await run
        } finally {
            session.metaRefreshInFlight = false
        }
    }

    async function refreshSessionMetaInner(session) {
        let changed = false
        try {
            const history = await session.cdp.send('Page.getNavigationHistory')
            const entries = Array.isArray(history?.entries) ? history.entries : []
            const currentIndex =
                typeof history?.currentIndex === 'number' ? history.currentIndex : -1
            const canBack = currentIndex > 0
            const canForward = currentIndex >= 0 && currentIndex < entries.length - 1
            if (canBack !== session.canBack || canForward !== session.canForward) {
                session.canBack = canBack
                session.canForward = canForward
                changed = true
            }
        } catch {}
        const currentUrl = session.page?.url?.() ?? ''
        try {
            const title = await session.page?.title?.()
            if (typeof title === 'string') {
                const trimmed = title.trim().slice(0, 500)
                // Chromium reports a provisional "Loading <url>" title while
                // a navigation is pending, and some pages briefly report the
                // bare URL as the title; keep the last real title instead of
                // persisting either placeholder into the tab strip.
                const provisional =
                    /^Loading\s+https?:\/\//i.test(trimmed) ||
                    (currentUrl !== '' && trimmed === currentUrl) ||
                    (session.pageUrl !== '' && trimmed === session.pageUrl)
                if (trimmed !== session.pageTitle && !provisional) {
                    session.pageTitle = trimmed
                    changed = true
                }
            }
        } catch {}
        try {
            if (currentUrl !== session.faviconUrl) {
                session.faviconUrl = currentUrl
                session.faviconDataUrl = ''
                changed = true
            }
            const favicon = await session.page?.evaluate(async () => {
                const link = document.querySelector(
                    'link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'
                )
                const href = link?.href || `${location.origin}/favicon.ico`
                const response = await fetch(href)
                if (!response.ok) return null
                const blob = await response.blob()
                if (blob.size > 16 * 1024) return null
                const bytes = new Uint8Array(await blob.arrayBuffer())
                let binary = ''
                for (const byte of bytes) binary += String.fromCharCode(byte)
                return `data:${blob.type || 'image/x-icon'};base64,${btoa(binary)}`
            })
            if (typeof favicon === 'string' && favicon.length <= 24 * 1024) {
                if (favicon !== session.faviconDataUrl) {
                    session.faviconDataUrl = favicon
                    changed = true
                }
            }
        } catch {}
        // A popup that started blank announces when its first real address
        // is observed here, even if no load event fired for it.
        announcePopupSoon(session, session.page, null, 'opened')
        if (changed && !session.closed && !session.suppressMetaBroadcast) broadcastState(session)
        return changed
    }

    function refreshSessionMetaSoon(session) {
        void refreshSessionMeta(session).catch(() => {})
    }

    function safePageUrl(page) {
        try {
            return typeof page?.url === 'function' ? page.url() : ''
        } catch {
            return ''
        }
    }

    // One presentation object per profile, shared by the tracker, the hub
    // and command merges: every writer mutates this object's fields in
    // place, so no path can strand another on a stale copy (review). The
    // attach merge folds viewer overrides (Studio locale, project time
    // zone) into the profile default (sidecar env); invalid overrides
    // keep the profile values instead of failing the attach.
    function mergePresentationFields(target, { locale, timeZone }) {
        const nextLocale = normalizeBrowserLocale(locale) ?? target.locale ?? null
        const nextTimeZone = normalizeBrowserTimeZone(timeZone) ?? target.timeZone ?? null
        target.locale = nextLocale
        target.timeZone = nextTimeZone
        target.acceptLanguage = acceptLanguageForLocale(nextLocale)
        return target
    }

    function presentationFor(profile, attach = {}) {
        const base = profile?.presentation ?? {}
        mergePresentationFields(base, attach)
        if (profile && profile.presentation !== base) profile.presentation = base
        return base
    }

    async function applySessionPresentation(session) {
        if (!session.cdp || !session.presentation) return
        await applyBrowserPresentation(session.cdp, session.presentation)
    }

    async function applySessionGeometry(session) {
        if (!session.cdp || !session.geometryApplied) return
        const geometry = session.geometry
        await session.cdp.send('Emulation.setDeviceMetricsOverride', {
            width: geometry.viewportWidth,
            height: geometry.viewportHeight,
            deviceScaleFactor: geometry.deviceScaleFactor,
            mobile: geometry.mobile,
        })
        if (geometry.mobile !== session.touchEnabled) {
            session.touchEnabled = geometry.mobile
            await session.cdp
                .send('Emulation.setTouchEmulationEnabled', {
                    enabled: geometry.mobile,
                    maxTouchPoints: geometry.mobile ? 1 : 0,
                })
                .catch(() => {})
        }
    }

    // A site-opened page becomes a tab in the panel (SPEC-022). The hub
    // announces each popup once, when its URL first becomes a real address,
    // and announces the close with the opener address so the panel can
    // return to the opener tab. Announcements carry addresses only, never
    // page text beyond the title the strip already shows.
    async function maybeAnnouncePopup(session, page, previous, reason, previousUrl) {
        if (session.closed || !session.socket || session.socket.readyState !== 1) return
        const tracker = session.profile?.pageTracker
        if (reason === 'closed') {
            if (previous && tracker?.isSiteOpened?.(previous)) {
                sendText(session.socket, {
                    type: 'popup',
                    phase: 'closed',
                    // Same 2048 bound the tab drain applies, so announce and
                    // record can never disagree on length (review).
                    url: String(previousUrl || safePageUrl(previous)).slice(0, 2048),
                    openerUrl: String(safePageUrl(page)).slice(0, 2048),
                })
            }
            return
        }
        if (!page || !tracker || session.announcedPopups.has(page)) return
        let url = safePageUrl(page)
        // A popup starts blank and navigates right after opening, and its
        // opener link resolves a tick after the page event. A background
        // popup has no bound CDP session to announce its load, so wait
        // briefly for both here.
        for (
            let attempt = 0;
            attempt < 40 &&
            (!/^https?:\/\//.test(url) ||
                (typeof page.opener === 'function' && !tracker.isSiteOpened(page)));
            attempt++
        ) {
            if (session.closed || page.isClosed?.()) return
            await new Promise(resolve => setTimeout(resolve, 50))
            url = safePageUrl(page)
        }
        if (!tracker.isSiteOpened(page)) return
        if (!/^https?:\/\//.test(url)) return
        if (session.closed || session.announcedPopups.has(page)) return
        session.announcedPopups.add(page)
        let title = ''
        try {
            title = (await page.title?.()) ?? ''
        } catch {}
        if (session.closed) return
        let openerUrl = ''
        try {
            const opener = await tracker.openerOf?.(page)
            openerUrl = safePageUrl(opener)
        } catch {}
        sendText(session.socket, {
            type: 'popup',
            phase: 'opened',
            url: url.slice(0, 2048),
            title: String(title).slice(0, 500),
            // A popup that did not take over (no recent holder input) is
            // announced as a background tab for the strip. The tracker's
            // current page, not the hub binding, decides: the rebind to a
            // foreground popup lags this announcement.
            ...((tracker.current ?? session.page) !== page ? { background: true } : {}),
            ...(openerUrl && openerUrl !== url ? { openerUrl: openerUrl.slice(0, 2048) } : {}),
        })
    }

    function announcePopupSoon(session, page, previous, reason, previousUrl) {
        void maybeAnnouncePopup(session, page, previous, reason, previousUrl).catch(() => {})
    }

    // Agent activity for watching people (SPEC-022): the sidecar command
    // surface reports what the Assistant is about to do, never page text.
    // The hub forwards it on the stream socket and the client draws the
    // pointer, the outline and the caption from it.
    function notifyAction(id, payload) {
        const session = sessions.get(id)
        if (!session || session.closed || !session.socket || session.socket.readyState !== 1) {
            return false
        }
        if (payload && typeof payload === 'object') {
            if (payload.loading !== undefined) session.loading = payload.loading === true
            sendText(session.socket, { type: 'action', ...payload })
        }
        // Only a panel the person can actually see counts as watching:
        // hidden panels must not slow the Assistant down.
        return session.clientVisible === true
    }

    function refreshSession(id) {
        const session = sessions.get(id)
        if (!session || session.closed) return false
        refreshSessionMetaSoon(session)
        broadcastState(session)
        return true
    }

    // Activity touches feed the profile recycle quiet window: a
    // command, panel input, or a delivered frame counts. The periodic
    // keep-alive touch only refreshes lastUsed (idle close), never
    // activity, so a panel left open and untouched goes quiet.
    function touch(session) {
        if (session.profile) {
            session.profile.lastUsed = now()
            session.profile.lastActivityAt = now()
        }
    }

    function touchKeepAlive(session) {
        if (session.profile) session.profile.lastUsed = now()
    }

    function ackCdpFrame(session, pending) {
        if (!pending) return
        // Ack on the session the frame arrived from, never the current
        // page's session: after a popup switch the stale ack must not
        // release a frame on the new page (review).
        const target = pending.cdp ?? session.cdp
        target?.send('Page.screencastFrameAck', { sessionId: pending.cdpSessionId }).catch(() => {})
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
        if (!socket || socket.readyState !== 1) return false
        if ((socket.bufferedAmount ?? 0) > maxSocketBufferedBytes) return false
        sendText(socket, {
            type: 'frame',
            seq: frame.seq,
            kind: frame.kind,
            width: frame.width,
            height: frame.height,
        })
        socket.send(encodeFramePacket(frame.seq, frame.bytes))
        return true
    }

    function resetStill(session) {
        session.stillSent = false
        session.stillStale = false
        session.stillEchoPending = false
        session.stillHash = null
        session.echoHash = null
        session.stillChanges = []
        session.stillReturns = 0
        session.stills.clear()
    }

    /**
     * What a stream frame means while the viewer sees a still. True when it is dealt with here;
     * false when the page is in motion, and the frame goes out as it is.
     */
    function coveredByStill(session, frameHash, arrivedAt) {
        if (frameHash === session.stillHash) {
            session.stillStale = false
            session.stillEchoPending = false
            return true
        }
        const kept = session.stills.get(frameHash)
        if (kept !== undefined) {
            session.stillEchoPending = false
            session.stillReturns += 1
            if (session.stillReturns > 1) {
                session.stillStale = true
                scheduleSettle(session, steadyMs)
                return true
            }
            session.stillStale = !deliverFrame(session, { ...kept, seq: ++session.seq })
            if (session.stillStale) scheduleSettle(session)
            else session.stillHash = frameHash
            return true
        }
        if (session.stillEchoPending) {
            // Capturing a still makes the compositor repaint: a transitional frame, then the
            // original one again on this build. When the original does not follow, the page may
            // have changed for real, and one more still tells; the same echo twice says no more.
            session.stillEchoPending = false
            if (frameHash === session.echoHash) return true
            session.echoHash = frameHash
            session.stillStale = true
            scheduleSettle(session)
            return true
        }
        if (session.lastWheelAt !== null && arrivedAt - session.lastWheelAt < scrollMotionMs)
            return false
        session.stillChanges = session.stillChanges.filter(
            at => arrivedAt - at < stillChangesWindowMs
        )
        session.stillChanges.push(arrivedAt)
        if (session.stillChanges.length > stillChangesMax) return false
        session.stillReturns = 0
        session.stillStale = true
        scheduleSettle(session, heldStillMs)
        return true
    }

    function scheduleSettle(session, delay = settleMs) {
        if (session.settleTimer) clearTimeout(session.settleTimer)
        session.settleTimer = setTimeout(() => {
            session.settleTimer = null
            void maybeSendStill(session)
        }, delay)
        session.settleTimer.unref?.()
    }

    async function maybeSendStill(session) {
        if (session.closed || !session.socket || (session.stillSent && !session.stillStale)) return
        if (session.stillInFlight) {
            // What changed during a capture gets its own, once that one is over.
            if (session.stillStale) scheduleSettle(session, heldStillMs)
            return
        }
        if (session.pending) {
            scheduleSettle(session)
            return
        }
        if (session.resizeInFlight) {
            // A resize is repainting at new metrics; a still captured now
            // would freeze the stale surface over the live frames.
            scheduleSettle(session)
            return
        }
        const changeAtCaptureStart = session.pageChange
        const depicted = session.streamHash
        session.stillInFlight = true
        try {
            // Without a clip: one moves and enlarges the page for the time of the capture, which
            // the stream shows, and counts from the top of the document, so that a scrolled page
            // came back displaced.
            const shot = await session.cdp.send('Page.captureScreenshot', {
                format: 'jpeg',
                quality: 90,
                captureBeyondViewport: false,
            })
            if (session.closed || !shot?.data) return
            if (session.pageChange !== changeAtCaptureStart) {
                // The page moved while capturing, so this still is stale.
                // Drop it and let the next settle capture a fresh one.
                scheduleSettle(session, session.stillStale ? heldStillMs : settleMs)
                return
            }
            const bytes = Buffer.from(shot.data, 'base64')
            // The next screencast start happens on a quiet page: use the
            // idle quality until motion resumes and adaptation lowers it.
            if (session.adaptiveQuality < 62) session.adaptiveQuality = 62
            const still = {
                seq: ++session.seq,
                kind: 'still',
                width: Math.round(
                    session.geometry.viewportWidth * session.geometry.deviceScaleFactor
                ),
                height: Math.round(
                    session.geometry.viewportHeight * session.geometry.deviceScaleFactor
                ),
                bytes,
            }
            const sent = deliverFrame(session, still)
            // Only latch the still when it reached the panel: a drop
            // under backpressure retries once the buffer drains.
            session.stillSent = sent
            session.stillEchoPending = sent
            session.stillStale = false
            if (!sent) return
            session.stillHash = depicted
            if (depicted !== null) {
                session.stills.delete(depicted)
                session.stills.set(depicted, still)
                if (session.stills.size > keptStills)
                    session.stills.delete(session.stills.keys().next().value)
            }
        } catch {
            // A failed still is not fatal: the next screencast frame wins.
        } finally {
            session.stillInFlight = false
        }
    }

    function onScreencastFrame(session, event) {
        if (session.closed || !event?.data) return
        if (session.pending) clearPending(session, true)
        const bytes = Buffer.from(event.data, 'base64')
        const frameHash = createHash('sha256').update(bytes).digest('hex')
        if (frameHash !== session.streamHash) session.pageChange += 1
        session.streamHash = frameHash
        if (session.stillSent) {
            const arrivedAt = now()
            if (coveredByStill(session, frameHash, arrivedAt)) {
                ackCdpFrame(session, { cdpSessionId: event.sessionId })
                touch(session)
                session.lastFrameAt = arrivedAt
                return
            }
            session.stillSent = false
            session.stillStale = false
            session.stillChanges = []
            session.stillReturns = 0
        }
        // 30 fps cap: a frame arriving less than one interval after the
        // last delivered frame is acknowledged and dropped, never queued.
        const arrivedAtGate = now()
        if (
            session.lastDeliveredAt !== null &&
            arrivedAtGate - session.lastDeliveredAt < minFrameIntervalMs
        ) {
            ackCdpFrame(session, { cdpSessionId: event.sessionId })
            session.lastFrameAt = arrivedAtGate
            scheduleSettle(session)
            return
        }
        session.lastDeliveredAt = arrivedAtGate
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
        scheduleSettle(session)
        touch(session)
        session.lastFrameAt = now()
        const socket = session.socket
        if (!socket || socket.readyState !== 1) {
            ackCdpFrame(session, { cdpSessionId: event.sessionId })
            session.lastFrame = frame
            return
        }
        if (!deliverFrame(session, frame)) {
            // Stalled consumer: ack Chromium right away instead of
            // holding a pending frame nobody will acknowledge.
            ackCdpFrame(session, { cdpSessionId: event.sessionId })
            return
        }
        const pending = {
            seq: frame.seq,
            cdpSessionId: event.sessionId,
            cdp: session.cdp,
            timer: null,
            frameAt: now(),
        }
        pending.timer = setTimeout(() => {
            if (session.pending === pending) {
                session.pending = null
                recordAckLatency(session, ackTimeoutMs)
                ackCdpFrame(session, pending)
            }
        }, ackTimeoutMs)
        pending.timer.unref?.()
        session.pending = pending
    }

    async function startScreencast(session) {
        await session.cdp.send('Page.startScreencast', {
            format: 'jpeg',
            quality: session.adaptiveQuality,
            maxWidth: session.geometry.captureWidth,
            maxHeight: session.geometry.captureHeight,
            everyNthFrame: 1,
            maxFramesInFlight: 1,
        })
    }

    // Rolling acknowledgement latency drives the moving quality: drop by
    // 10 at most every 2 s while slow, raise by 5 every 5 s while fast.
    function recordAckLatency(session, latencyMs) {
        if (session.closed || !Number.isFinite(latencyMs)) return
        session.ackLatencies.push(latencyMs)
        if (session.ackLatencies.length > 20) session.ackLatencies.shift()
        const recent = session.ackLatencies.slice(-10)
        const average = recent.reduce((sum, value) => sum + value, 0) / recent.length
        const currentTime = now()
        if (
            average > 120 &&
            currentTime - Math.max(session.lastQualityDropAt, session.createdAt) >= 2_000
        ) {
            if (session.adaptiveQuality > 35) {
                session.adaptiveQuality = Math.max(35, session.adaptiveQuality - 10)
                session.lastQualityDropAt = currentTime
                void restartScreencast(session).then(() => broadcastState(session))
            }
            return
        }
        if (
            average < 60 &&
            currentTime - Math.max(session.lastQualityRaiseAt, session.createdAt) >= 5_000 &&
            session.adaptiveQuality < 62
        ) {
            session.adaptiveQuality = Math.min(62, session.adaptiveQuality + 5)
            session.lastQualityRaiseAt = currentTime
            void restartScreencast(session).then(() => broadcastState(session))
        }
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

    // Page close handlers close over the whole session object. Removing
    // them on teardown and on page switch keeps a long-lived page from
    // retaining every dead session ever attached to it (issue #394:
    // measured retained heap per attach/detach cycle).
    function removeCloseHandlers(session, onlyPage = null) {
        if (!session.closeHandlers?.length) return
        const remaining = []
        for (const entry of session.closeHandlers) {
            if (onlyPage && entry.page !== onlyPage) {
                remaining.push(entry)
                continue
            }
            try {
                entry.page.removeListener?.('close', entry.handler)
            } catch {}
            session.closeWatchedPages.delete(entry.page)
        }
        session.closeHandlers = remaining
    }

    function unsubscribeSessionTracker(session) {
        try {
            session.unsubscribeCurrent?.()
        } catch {}
        try {
            session.unsubscribeBlocked?.()
        } catch {}
        try {
            session.unsubscribeOpened?.()
        } catch {}
        session.unsubscribeCurrent = null
        session.unsubscribeBlocked = null
        session.unsubscribeOpened = null
    }

    // Follow the tracker's current page: a popup opening switches the
    // screencast to it, a self-closing popup switches back to its
    // opener, and a tab activation switches without navigating.
    function subscribeSessionTracker(session) {
        unsubscribeSessionTracker(session)
        const tracker = session.profile?.pageTracker
        if (typeof tracker?.onCurrentChange === 'function') {
            session.unsubscribeCurrent = tracker.onCurrentChange((page, previous, reason) => {
                if (session.closed || !page || session.page === page) return
                const previousUrl = safePageUrl(previous)
                void rebindSessionPage(session, page, previous, reason, previousUrl).catch(() => {})
            })
        }
        if (typeof tracker?.onPopupOpened === 'function') {
            session.unsubscribeOpened = tracker.onPopupOpened(page => {
                announcePopupSoon(session, page, null, 'opened')
            })
        }
        if (typeof tracker?.onPopupBlocked === 'function') {
            session.unsubscribeBlocked = tracker.onPopupBlocked(() => {
                if (session.closed || !session.socket || session.socket.readyState !== 1) return
                sendText(session.socket, {
                    type: 'notice',
                    code: 'POPUP_BLOCKED',
                    message: 'This site opened a window that could not be shown.',
                })
            })
        }
        // Popup takeover consent: only input from whoever holds control,
        // within the last second, may switch the page under the viewer.
        // Anything else lands as a background tab (review).
        if (typeof tracker?.setAutoActivatePolicy === 'function') {
            tracker.setAutoActivatePolicy(
                () => session.lastInputFromHolder === true && now() - session.lastInputAt <= 1000
            )
        }
    }

    function teardownSession(session) {
        if (session.closed) return
        session.closed = true
        logInfo('browser.stream.detached', { session: sessionRef(session.id) })
        unsubscribeSessionTracker(session)
        removeCloseHandlers(session)
        try {
            session.profile?.pageTracker?.setAutoActivatePolicy?.(null)
        } catch {}
        clearPending(session, false)
        if (session.settleTimer) clearTimeout(session.settleTimer)
        if (session.touchTimer) clearInterval(session.touchTimer)
        if (session.typingTimer) clearTimeout(session.typingTimer)
        if (session.resizeTimer) clearTimeout(session.resizeTimer)
        session.resizeTimer = null
        session.pendingResize = null
        clearWheel(session)
        if (session.navTimer) clearTimeout(session.navTimer)
        session.navTimer = null
        session.navPending = null
        // A torn-down session must not leave a lease or epoch behind for
        // the next attach on the same profile.
        control.delete(session.id)
        session.cdp?.send('Page.stopScreencast').catch(() => {})
        const detached = session.cdp?.detach?.()
        detached?.catch?.(() => {})
        if (sessions.get(session.id) === session) sessions.delete(session.id)
        if (session.socket && socketSessions.get(session.socket) === session) {
            socketSessions.delete(session.socket)
        }
    }

    function attachBoundPageHandlers(session, cdp, page) {
        cdp.on('Page.screencastFrame', event => {
            // Frames from a page the screencast already switched away from
            // are acked on their own session and dropped, never delivered
            // as the new page's frame (review).
            if (session.cdp !== cdp) {
                cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {})
                return
            }
            onScreencastFrame(session, event)
        })
        if (typeof cdp.on === 'function') {
            cdp.on('Page.loadEventFired', () => {
                if (session.closed || session.cdp !== cdp) return
                session.loading = false
                broadcastState(session)
                refreshSessionMetaSoon(session)
                announcePopupSoon(session, page, null, 'opened')
            })
            // Heavy pages fire window load late (or not at all while
            // resources pend); the real title is already readable at
            // DOMContentLoaded, and the page can be used then, so
            // refresh metadata and end the loading state here too instead
            // of leaving the provisional title and spinner in the panel.
            cdp.on('Page.domContentEventFired', () => {
                if (session.closed || session.cdp !== cdp) return
                session.loading = false
                broadcastState(session)
                refreshSessionMetaSoon(session)
                announcePopupSoon(session, page, null, 'opened')
            })
            // Address bar and history availability must track the page,
            // not the last command: main-frame commits and SPA document
            // changes (pushState) push state as they happen. Iframe
            // changes never move the address bar.
            cdp.on('Page.frameNavigated', event => {
                if (session.closed || session.cdp !== cdp) return
                const frame = event?.frame
                if (!frame || frame.parentId) return
                if (typeof frame.id === 'string') session.mainFrameId = frame.id
                session.loading = true
                pushNavigationState(session, frame.url)
            })
            cdp.on('Page.navigatedWithinDocument', event => {
                if (session.closed || session.cdp !== cdp) return
                if (typeof event?.url !== 'string' || !event.url) return
                if (session.mainFrameId) {
                    if (event.frameId !== session.mainFrameId) return
                } else if (event.url !== (session.page?.url?.() ?? '')) {
                    return
                }
                pushNavigationState(session, event.url)
            })
        }
        if (typeof cdp.on === 'function') {
            cdp.on('disconnected', () => {
                // A profile restart closes Chromium on purpose; the
                // session rebinds to the reopened profile instead.
                if (session.restarting) return
                if (session.cdp !== cdp) return
                const wasReplaced = session.socket && socketSessions.get(session.socket) !== session
                if (!wasReplaced) teardownSession(session)
            })
        }
        if (page && typeof page.once === 'function' && !session.closeWatchedPages.has(page)) {
            session.closeWatchedPages.add(page)
            const onPageClose = () => {
                if (session.closed || session.page !== page) return
                // With a page tracker the current-change subscription moves
                // the screencast to the fallback page (the opener for a
                // self-closing popup). Without one, keep the legacy close.
                if (session.profile?.pageTracker) return
                const socketToClose = session.socket
                teardownSession(session)
                if (socketToClose) {
                    sendText(socketToClose, { type: 'closed', reason: 'page_closed' })
                    socketToClose.close(1001, 'page closed')
                }
            }
            page.once('close', onPageClose)
            session.closeHandlers.push({ page, handler: onPageClose })
        }
    }

    // Opens (or reopens) the CDP session for one page: Page domain, the
    // resized geometry and presentation when already chosen, handlers, and
    // the screencast. Used for the first attach and for every page switch.
    async function bindSessionPage(session, page) {
        session.page = page
        refreshTypingSoon(session)
        session.cdp = await openCdpSession(page)
        try {
            // Chromium delivers Page.loadEventFired and Page.domContentEventFired
            // only to sessions that enabled the Page domain; without this the
            // handlers above never run on a real page.
            await session.cdp.send('Page.enable')
            // The root frame id from the frame tree is the authority for
            // within-document changes; inferring it later from frameNavigated
            // events (or the page url) misses frames that never re-commit.
            try {
                const tree = await session.cdp.send('Page.getFrameTree')
                const rootId = tree?.frameTree?.frame?.id
                session.mainFrameId = typeof rootId === 'string' ? rootId : null
            } catch {
                session.mainFrameId = null
            }
            await applySessionGeometry(session)
            await applySessionPresentation(session)
            attachBoundPageHandlers(session, session.cdp, page)
            await startScreencast(session)
        } catch (error) {
            // A half-open CDP session must not leak when a later bind
            // step fails (the page vanished mid-switch): detach it
            // before the fallback bind overwrites session.cdp.
            const failed = session.cdp
            session.cdp = null
            const detached = failed?.detach?.()
            detached?.catch?.(() => {})
            throw error
        }
    }

    // Moves the screencast to another live page of the same profile (a
    // popup opened, a popup closed back to its opener, a tab activated).
    // Serialized with screencast restarts so stop and start pairs never
    // interleave across page generations.
    function rebindSessionPage(session, page, previous, reason, previousUrl) {
        // Input dispatch pauses while the screencast moves between pages:
        // a keystroke or click must never land on the wrong page (review).
        session.pageSwitchInProgress = true
        const run = session.restartChain.then(async () => {
            if (session.closed || !page || session.page === page) return
            const oldCdp = session.cdp
            clearPending(session, false)
            if (session.settleTimer) {
                clearTimeout(session.settleTimer)
                session.settleTimer = null
            }
            resetStill(session)
            session.lastDeliveredAt = null
            session.touchEnabled = false
            session.mainFrameId = null
            session.lastPushedNavKey = ''
            clearWheel(session)
            if (session.navTimer) clearTimeout(session.navTimer)
            session.navTimer = null
            session.navPending = null
            removeCloseHandlers(session, session.page)
            if (oldCdp) {
                oldCdp.send('Page.stopScreencast').catch(() => {})
                const detached = oldCdp.detach?.()
                detached?.catch?.(() => {})
            }
            session.cdp = null
            let bound = false
            try {
                await bindSessionPage(session, page)
                bound = true
            } catch {
                // The page went away during the switch: fall back to the
                // tracker's current page, or close the stream honestly.
                let fallback = null
                try {
                    fallback = await session.profile?.getPage?.()
                } catch {}
                if (fallback && fallback !== page && !session.closed) {
                    try {
                        await bindSessionPage(session, fallback)
                        page = fallback
                        bound = true
                    } catch {}
                }
            }
            if (!bound) {
                teardownSession(session)
                return
            }
            if (session.closed) return
            // A page switch changes what every actor sees, like a resize:
            // the epoch moves and stale agent commands fail.
            try {
                control.resize(session.id)
            } catch {}
            session.lastFrame = null
            refreshPageInfo(session)
            broadcastState(session)
            refreshSessionMetaSoon(session)
            announcePopupSoon(session, page, previous, reason, previousUrl)
        })
        session.restartChain = run.catch(() => {})
        void run.finally(() => {
            session.pageSwitchInProgress = false
        })
        return run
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
                socketSessions.delete(existing.socket)
                existing.socket.close(1000, 'replaced')
            }
            existing.socket = socket
            socketSessions.set(socket, existing)
            const reattachLocale = normalizeBrowserLocale(message.locale)
            const reattachTimeZone = normalizeBrowserTimeZone(message.timeZone)
            if ((reattachLocale || reattachTimeZone) && existing.presentation) {
                mergePresentationFields(existing.presentation, {
                    locale: reattachLocale,
                    timeZone: reattachTimeZone,
                })
                void applySessionPresentation(existing).catch(() => {})
            }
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
            typing: null,
            typingTimer: null,
            stillSent: false,
            stillStale: false,
            stillInFlight: false,
            stillEchoPending: false,
            stillHash: null,
            echoHash: null,
            stillChanges: [],
            stills: new Map(),
            stillReturns: 0,
            streamHash: null,
            pageChange: 0,
            lastWheelAt: null,
            adaptiveQuality: 62,
            ackLatencies: [],
            lastQualityDropAt: 0,
            lastQualityRaiseAt: 0,
            createdAt: now(),
            lastResizeAppliedAt: 0,
            resizeTimer: null,
            pendingResize: null,
            resizeGeneration: 0,
            resizeInFlight: false,
            resizeChain: Promise.resolve(),
            wheelPending: null,
            wheelTimer: null,
            wheelInFlight: false,
            restartChain: Promise.resolve(),
            geometry: defaultGeometry(),
            pageUrl: 'about:blank',
            pageOrigin: 'about:blank',
            pageSecurity: 'other',
            mainFrameId: null,
            navTimer: null,
            navPending: null,
            lastPushedNavKey: '',
            metaRefreshInFlight: false,
            metaRefreshQueued: false,
            metaRefreshTail: null,
            navFlushPromise: null,
            pageTitle: '',
            loading: false,
            canBack: false,
            canForward: false,
            lastFrameAt: null,
            lastDeliveredAt: null,
            clientVisible: false,
            touchEnabled: false,
            faviconUrl: '',
            faviconDataUrl: '',
            lastEpoch: 0,
            closed: false,
            presentation: null,
            lastInputAt: 0,
            lastInputFromHolder: false,
            pageSwitchInProgress: false,
            restarting: false,
            announcedPopups: new WeakSet(),
            closeWatchedPages: new WeakSet(),
            closeHandlers: [],
            geometryApplied: false,
            unsubscribeCurrent: null,
            unsubscribeBlocked: null,
            unsubscribeOpened: null,
        }
        sessions.set(id, session)
        socketSessions.set(socket, session)
        try {
            await profiles.run(
                id,
                Buffer.from(profileKey, 'hex'),
                async profile => {
                    session.profile = profile
                    session.presentation = presentationFor(profile, message)
                    const page = await profile.getPage()
                    await bindSessionPage(session, page)
                },
                { ownerId, mutates: false, checkpoint: false }
            )
        } catch (error) {
            teardownSession(session)
            throw error
        }

        subscribeSessionTracker(session)
        // Attaching to a profile whose current page is already a popup
        // (opened while nobody watched) announces it like a fresh popup.
        announcePopupSoon(session, session.page, null, 'opened')
        session.touchTimer = setInterval(() => {
            if (session.closed) return
            touchKeepAlive(session)
            const epoch = control.describe(session.id, {}).epoch
            if (epoch !== session.lastEpoch) broadcastState(session)
        }, 5_000)
        session.touchTimer.unref?.()

        refreshPageInfo(session)
        refreshSessionMetaSoon(session)
        session.lastEpoch = control.describe(session.id, {}).epoch
        logInfo('browser.stream.attached', { session: sessionRef(session.id) })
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
        // A press can change the page URL, which viewers and the submit
        // anchor need in the next state. Moves and wheels stay silent.
        if (eventType === 'mousePressed') broadcastState(session)
        if (eventType === 'mouseReleased') refreshTypingSoon(session, true)
    }

    function clearWheel(session) {
        if (session.wheelTimer) clearTimeout(session.wheelTimer)
        session.wheelTimer = null
        session.wheelPending = null
    }

    function scheduleWheelSlice(session, delayMs = wheelSliceMs) {
        if (
            session.closed ||
            session.wheelTimer ||
            session.wheelInFlight ||
            !session.wheelPending
        ) {
            return
        }
        session.wheelTimer = setTimeout(
            () => {
                session.wheelTimer = null
                void pumpWheel(session)
            },
            Math.max(0, delayMs)
        )
        session.wheelTimer.unref?.()
    }

    async function sendWheelSlice(session, params) {
        let timer
        try {
            return await Promise.race([
                session.cdp.send('Input.dispatchMouseEvent', params),
                new Promise((_, reject) => {
                    timer = setTimeout(
                        () => reject(new Error('Wheel dispatch timed out')),
                        wheelSendTimeoutMs
                    )
                    timer.unref?.()
                }),
            ])
        } finally {
            clearTimeout(timer)
        }
    }

    async function pumpWheel(session) {
        const pending = session.wheelPending
        if (!pending || session.closed || session.wheelInFlight) return
        if (now() - pending.firstEnqueuedAt > wheelLatencyBudgetMs) {
            if (session.wheelPending === pending) session.wheelPending = null
            return
        }
        try {
            control.assertStudioAction(session.id, pending.caller)
        } catch (error) {
            if (session.wheelPending === pending) session.wheelPending = null
            if (!session.closed) sendError(session.socket, error, pending.replyTo)
            return
        }
        if (Math.abs(pending.deltaX) < 1e-9) pending.deltaX = 0
        if (Math.abs(pending.deltaY) < 1e-9) pending.deltaY = 0
        if (pending.deltaX === 0 && pending.deltaY === 0) {
            if (session.wheelPending === pending) session.wheelPending = null
            return
        }
        const stepX = clamp(pending.deltaX, -wheelMaxSlicePx, wheelMaxSlicePx)
        const stepY = clamp(pending.deltaY, -wheelMaxSlicePx, wheelMaxSlicePx)
        pending.deltaX = clamp(pending.deltaX - stepX, -wheelMaxPendingPx, wheelMaxPendingPx)
        pending.deltaY = clamp(pending.deltaY - stepY, -wheelMaxPendingPx, wheelMaxPendingPx)
        const stepStartedAt = now()
        session.wheelInFlight = true
        try {
            await sendWheelSlice(session, {
                type: 'mouseWheel',
                x: pending.x,
                y: pending.y,
                deltaX: stepX,
                deltaY: stepY,
            })
            touch(session)
        } catch (error) {
            session.wheelInFlight = false
            if (session.wheelPending === pending) session.wheelPending = null
            if (!session.closed) sendError(session.socket, error, pending.replyTo)
            return
        }
        session.wheelInFlight = false
        if (session.closed || session.wheelPending !== pending) return
        if (pending.deltaX !== 0 || pending.deltaY !== 0) {
            // Space slices from step start, not from dispatch completion,
            // so round-trip time under the slice interval does not stretch
            // the cadence; a slower round trip stretches it to that time.
            scheduleWheelSlice(session, wheelSliceMs - (now() - stepStartedAt))
        } else {
            session.wheelPending = null
        }
    }

    async function handleWheel(session, message) {
        const caller = callerFrom(message)
        control.assertStudioAction(session.id, caller)
        const deltaX = finiteNumber(message.deltaX, 'wheel x')
        const deltaY = finiteNumber(message.deltaY, 'wheel y')
        if (Math.abs(deltaX) > 2000 || Math.abs(deltaY) > 2000) {
            throw new StreamInputError('Invalid wheel distance')
        }
        const x = coordinate(message.x ?? 0, 'pointer x')
        const y = coordinate(message.y ?? 0, 'pointer y')
        const pending = session.wheelPending
        if (pending) {
            const reversed =
                (pending.deltaX !== 0 &&
                    deltaX !== 0 &&
                    Math.sign(deltaX) !== Math.sign(pending.deltaX)) ||
                (pending.deltaY !== 0 &&
                    deltaY !== 0 &&
                    Math.sign(deltaY) !== Math.sign(pending.deltaY))
            pending.x = x
            pending.y = y
            pending.caller = caller
            if (reversed) {
                pending.deltaX = deltaX
                pending.deltaY = deltaY
                pending.firstEnqueuedAt = now()
            } else {
                pending.deltaX = clamp(
                    pending.deltaX + deltaX,
                    -wheelMaxPendingPx,
                    wheelMaxPendingPx
                )
                pending.deltaY = clamp(
                    pending.deltaY + deltaY,
                    -wheelMaxPendingPx,
                    wheelMaxPendingPx
                )
            }
            touch(session)
            return
        }
        session.wheelPending = {
            x,
            y,
            deltaX,
            deltaY,
            caller,
            replyTo: message.for,
            firstEnqueuedAt: now(),
        }
        touch(session)
        void pumpWheel(session)
    }

    async function handleKey(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        const key = boundedText(message.key, 80, 'key')
        const phase = message.phase === undefined ? 'down' : message.phase
        if (phase !== 'down' && phase !== 'up') throw new StreamInputError('Invalid key phase')
        const code = message.code === undefined ? '' : boundedText(message.code, 80, 'key code')
        const modifiers =
            message.modifiers === undefined ? 0 : finiteNumber(message.modifiers, 'key modifiers')
        // Chromium performs default actions for paging and editing keys
        // (scrolling on PageDown, arrows, Home/End) only with a virtual key
        // code; key/code alone reaches page listeners but never scrolls.
        const virtualKeyCode = virtualKeyCodeFor(code, key)
        const keyFields = {
            key,
            code,
            modifiers,
            ...(virtualKeyCode !== undefined
                ? { windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode }
                : {}),
        }
        if (phase === 'up') {
            await session.cdp.send('Input.dispatchKeyEvent', {
                type: 'keyUp',
                ...keyFields,
            })
        } else {
            await session.cdp.send('Input.dispatchKeyEvent', {
                type: 'keyDown',
                ...keyFields,
            })
            // CDP modifier bits: Alt 1, Control 2, Meta 4. A chorded key
            // is a shortcut, not typed text, so it never produces a char
            // event a page could mistake for input.
            const chorded = (modifiers & 7) !== 0
            const isEnter = key === 'Enter' || code === 'Enter' || code === 'NumpadEnter'
            if (!chorded && isEnter) {
                // Chromium submits forms and activates buttons on the
                // Enter char event; a bare keyDown reaches listeners but
                // never submits. The control surface probe that predicts
                // submission stays in server.mjs, untouched by this path.
                await session.cdp.send('Input.dispatchKeyEvent', {
                    type: 'char',
                    key: 'Enter',
                    text: '\r',
                    code,
                    modifiers,
                    windowsVirtualKeyCode: 13,
                    nativeVirtualKeyCode: 13,
                })
            } else if (!chorded && typeof message.text === 'string' && message.text.length === 1) {
                await session.cdp.send('Input.dispatchKeyEvent', {
                    type: 'char',
                    key: message.text,
                    text: message.text,
                    modifiers,
                })
            } else if (!chorded && typeof message.text === 'string' && message.text.length > 1) {
                await session.cdp.send('Input.insertText', { text: message.text.slice(0, 20_000) })
            }
        }
        touch(session)
        if (phase === 'down') broadcastState(session)
        if (phase === 'down' && (key === 'Enter' || key === 'Tab')) refreshTypingSoon(session)
    }

    async function handleInsertText(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        const textValue = boundedText(message.text, 20_000, 'text')
        await session.cdp.send('Input.insertText', { text: textValue })
        touch(session)
        broadcastState(session)
    }

    async function handleNavigate(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        const rawUrl = boundedText(message.url, 4000, 'address')
        if (rawUrl === 'about:blank') {
            session.loading = true
            const cleared = await session.cdp.send('Page.navigate', { url: 'about:blank' })
            if (cleared?.errorText && !isSupersededNavigation(cleared)) {
                session.loading = false
                throw new StreamInputError('The page could not be loaded', 'NAVIGATION_FAILED')
            }
            session.loading = false
            touch(session)
            broadcastState(session)
            refreshSessionMetaSoon(session)
            return
        }
        let url
        try {
            url = new URL(rawUrl)
        } catch {
            throw new StreamInputError('Use an HTTP or HTTPS address without credentials')
        }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            throw new StreamInputError('Use an HTTP or HTTPS address without credentials')
        }
        session.loading = true
        const result = await session.cdp.send('Page.navigate', { url: url.href })
        if (result?.errorText && !isSupersededNavigation(result)) {
            session.loading = false
            throw new StreamInputError('The page could not be loaded', 'NAVIGATION_FAILED')
        }
        touch(session)
        broadcastState(session)
        refreshSessionMetaSoon(session)
    }

    async function handleHistory(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        if (message.direction !== 'back' && message.direction !== 'forward') {
            throw new StreamInputError('Invalid history direction')
        }
        session.loading = true
        try {
            await navigateHistoryDirection(session.cdp, message.direction)
        } catch (error) {
            session.loading = false
            if (error instanceof StreamInputError) throw error
            throw new StreamInputError(
                'The browser could not complete this action',
                'HISTORY_FAILED'
            )
        }
        touch(session)
        broadcastState(session)
        refreshSessionMetaSoon(session)
    }

    async function handleReload(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        session.loading = true
        await session.cdp.send('Page.reload', { ignoreCache: false })
        touch(session)
        broadcastState(session)
        refreshSessionMetaSoon(session)
    }

    async function handleStop(session, message) {
        control.assertStudioAction(session.id, callerFrom(message))
        await session.cdp.send('Page.stopLoading')
        session.loading = false
        touch(session)
        broadcastState(session)
    }

    function assertResizeAllowed(session, message) {
        const caller = callerFrom(message)
        const state = control.describe(session.id, caller)
        if (state.state === 'taken' && !state.ownedByCaller) {
            throw new ControlConflictError(
                409,
                'Another Studio tab has control of this browser.',
                'LEASE_HELD_BY_OTHER'
            )
        }
        if (state.ownedByCaller) {
            control.assertStudioAction(session.id, caller)
        }
        return caller
    }

    async function applyResize(session, message) {
        const geometry = computeStreamGeometry(message)
        const explicitQuality = message.quality === undefined ? null : geometry.quality
        const viewportChanged =
            geometry.viewportWidth !== session.geometry.viewportWidth ||
            geometry.viewportHeight !== session.geometry.viewportHeight ||
            geometry.deviceScaleFactor !== session.geometry.deviceScaleFactor ||
            geometry.mobile !== session.geometry.mobile
        const captureChanged =
            geometry.captureWidth !== session.geometry.captureWidth ||
            geometry.captureHeight !== session.geometry.captureHeight
        const qualityChanged =
            explicitQuality !== null && explicitQuality !== session.adaptiveQuality
        if (!viewportChanged && !captureChanged && !qualityChanged) return
        if (!session.cdp) {
            // Mid page-switch there is no CDP session to resize. Remember
            // the geometry so the bind that follows applies it (review).
            session.geometry = geometry
            session.geometryApplied = true
            return
        }
        // Resizes can overlap (a slow apply still awaiting CDP while a newer
        // one starts). A generation token stops the older apply from
        // restoring stale geometry over the newer one when it resumes.
        const generation = ++session.resizeGeneration
        session.resizeInFlight = true
        try {
            if (viewportChanged) {
                session.geometry = geometry
                session.geometryApplied = true
                await applySessionGeometry(session)
                if (generation !== session.resizeGeneration) return
                // Force a repaint at the new metrics before capture
                // restarts: the compositor surface otherwise still holds
                // the old viewport layout, and the first frames of the
                // restarted screencast can ship blank regions offset from
                // the layout (live: content squeezed into a bottom strip
                // right after takeover resizing the pane, while the person
                // already types into it). The capture itself is discarded;
                // presenting it is the point. Params mirror the still
                // capture (viewport clip, no beyond-viewport) at lower
                // quality so stills stay identifiable by quality.
                await session.cdp
                    .send('Page.captureScreenshot', {
                        format: 'jpeg',
                        quality: 50,
                        captureBeyondViewport: false,
                        clip: {
                            x: 0,
                            y: 0,
                            width: geometry.viewportWidth,
                            height: geometry.viewportHeight,
                            scale: geometry.deviceScaleFactor,
                        },
                    })
                    .catch(() => {})
                if (generation !== session.resizeGeneration) return
            }
            session.geometry = geometry
            // A still at the former size says nothing about this one.
            if (captureChanged || viewportChanged) resetStill(session)
            if (explicitQuality !== null) session.adaptiveQuality = explicitQuality
            session.lastResizeAppliedAt = now()
            control.resize(session.id)
            if (captureChanged || qualityChanged) await restartScreencast(session)
            if (generation !== session.resizeGeneration) return
            touch(session)
            broadcastState(session)
        } finally {
            if (generation === session.resizeGeneration) session.resizeInFlight = false
        }
    }

    // Resizes arrive during panel drags many times per second. Keep only
    // the latest request, apply it after a short quiet period, and never
    // apply more often than the minimum interval.
    function scheduleResize(session, message) {
        assertResizeAllowed(session, message)
        session.pendingResize = { message, replyTo: message.for }
        if (session.resizeTimer) clearTimeout(session.resizeTimer)
        const sinceApplied = now() - session.lastResizeAppliedAt
        const delay = Math.max(resizeCoalesceMs, resizeMinIntervalMs - sinceApplied, 0)
        session.resizeTimer = setTimeout(() => {
            session.resizeTimer = null
            const pending = session.pendingResize
            session.pendingResize = null
            if (!pending || session.closed) return
            // Serialize applies: an older apply still awaiting CDP must
            // finish before the newer one's metrics land, or its stale
            // override would execute last on the device.
            session.resizeChain = session.resizeChain
                .then(() => applyResize(session, pending.message))
                .catch(error => sendError(session.socket, error, pending.replyTo))
        }, delay)
        session.resizeTimer.unref?.()
    }

    async function handleResize(session, message) {
        scheduleResize(session, message)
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
                        recordAckLatency(
                            session,
                            Math.max(0, now() - (session.pending.frameAt ?? now()))
                        )
                        clearPending(session, true)
                    }
                    return
                }
                case 'resize':
                    try {
                        await handleResize(session, message)
                    } catch (error) {
                        // A watcher tab's resize is ignored silently: its
                        // pane size is not an error condition.
                        if (
                            !(
                                error instanceof ControlConflictError &&
                                error.code === 'LEASE_HELD_BY_OTHER'
                            )
                        ) {
                            throw error
                        }
                    }
                    return
                case 'visibility':
                    session.clientVisible = message.visible === true
                    return
                case 'presentation': {
                    // Same gate as resize: a watcher without control may
                    // not re-present the shared page (review).
                    assertResizeAllowed(session, message)
                    // A later viewer brings its own Studio locale or the
                    // project zone changed: merge over the session values.
                    const locale = normalizeBrowserLocale(message.locale)
                    const timeZone = normalizeBrowserTimeZone(message.timeZone)
                    if ((locale || timeZone) && session.presentation) {
                        mergePresentationFields(session.presentation, { locale, timeZone })
                        await applySessionPresentation(session).catch(() => {})
                    }
                    return
                }
                case 'pointer':
                    // Never dispatch into a page switch in progress, and
                    // remember holder input: a popup opening right after
                    // it (a click on "Sign in") may take over the stream.
                    if (session.pageSwitchInProgress) return
                    await handlePointer(session, message)
                    session.lastInputAt = now()
                    session.lastInputFromHolder = true
                    return
                case 'wheel':
                    if (session.pageSwitchInProgress) return
                    session.lastWheelAt = now()
                    await handleWheel(session, message)
                    session.lastInputAt = now()
                    session.lastInputFromHolder = true
                    return
                case 'key':
                    if (session.pageSwitchInProgress) return
                    await handleKey(session, message)
                    session.lastInputAt = now()
                    session.lastInputFromHolder = true
                    return
                case 'insert-text':
                    if (session.pageSwitchInProgress) return
                    await handleInsertText(session, message)
                    session.lastInputAt = now()
                    session.lastInputFromHolder = true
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
                    clearWheel(session)
                    logInfo('browser.lease', {
                        session: sessionRef(session.id),
                        outcome: 'taken',
                    })
                    onTake?.(session.id)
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
                    clearWheel(session)
                    logInfo('browser.lease', {
                        session: sessionRef(session.id),
                        outcome: 'released',
                    })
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
                    clearWheel(session)
                    logInfo('browser.lease', {
                        session: sessionRef(session.id),
                        outcome: 'resumed',
                    })
                    broadcastState(session)
                    return
                }
                case 'detach': {
                    const caller = callerFrom(message)
                    const state = control.describe(session.id, caller)
                    if (state.ownedByCaller && caller.clientId) {
                        control.release(session.id, caller)
                        clearWheel(session)
                        broadcastState(session)
                    }
                    return
                }
                default:
                    throw new StreamInputError('Unknown stream message')
            }
        } catch (error) {
            logStreamError(socketSessions.get(socket)?.id, error?.code ?? 'STREAM_ERROR')
            sendError(socket, error, replyTo)
        }
    }

    function detachSocket(socket) {
        const session = socketSessions.get(socket)
        socketSessions.delete(socket)
        if (!session) return
        // A replaced socket closing late must not tear down the session
        // its replacement now owns.
        if (session.socket !== socket) return
        session.socket = null
        teardownSession(session)
    }

    function closeAll() {
        for (const session of [...sessions.values()]) teardownSession(session)
        sessions.clear()
        socketSessions.clear()
    }

    // A profile restart (quiet-gap recycle) closes Chromium under a
    // watched session: keep the session and socket, swap in the
    // reopened profile, rebind the screencast to its restored current
    // page, and tell the panel in one calm notice line.
    profiles.addRestartListener?.(async (id, phase, profile) => {
        const session = sessions.get(id)
        if (!session || session.closed) return
        if (phase === 'closing') {
            session.restarting = true
            session.pageSwitchInProgress = true
            return
        }
        if (phase !== 'restarted' || !profile) return
        try {
            session.profile = profile
            session.presentation = presentationFor(profile, {
                locale: session.presentation?.locale,
                timeZone: session.presentation?.timeZone,
            })
            unsubscribeSessionTracker(session)
            removeCloseHandlers(session)
            session.lastFrame = null
            resetStill(session)
            session.lastDeliveredAt = null
            subscribeSessionTracker(session)
            const page = await profile.getPage()
            await rebindSessionPage(session, page, null, 'restarted', '')
            if (!session.closed && session.socket && session.socket.readyState === 1) {
                sendText(session.socket, {
                    type: 'notice',
                    code: 'BROWSER_RESTARTED',
                    message:
                        'The browser restarted. The open page was restored; anything typed but not submitted is gone.',
                })
            }
        } catch {
            // The rebind failure path closes the stream honestly.
        } finally {
            session.restarting = false
        }
    })

    return {
        handleMessage,
        detachSocket,
        closeAll,
        notifyAction,
        refreshSession,
        get sessionCount() {
            return sessions.size
        },
        hasSession(id) {
            const session = sessions.get(id)
            return Boolean(session && !session.closed)
        },
    }
}
