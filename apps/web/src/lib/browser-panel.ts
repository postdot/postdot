export interface BrowserPanelPreferences {
    readonly width: number
    readonly side: 'left' | 'right'
    readonly maximized: boolean
    readonly autoOpen: boolean
}

export const defaultBrowserPanelPreferences: BrowserPanelPreferences = {
    width: 880,
    side: 'right',
    maximized: false,
    autoOpen: true,
}

/** The split pane never goes below 480 px and never takes more than 70 percent. */
export function clampBrowserWidth(width: number, available: number): number {
    if (!Number.isFinite(width) || available <= 0) return defaultBrowserPanelPreferences.width
    const minimum = Math.min(480, Math.floor(available / 2))
    const maximum = Math.max(minimum, Math.floor(available * 0.7))
    return Math.min(maximum, Math.max(minimum, Math.round(width)))
}

export function browserPanelLimits(available: number) {
    const minimum = Math.min(480, Math.floor(available / 2))
    return { minimum, maximum: Math.max(minimum, Math.floor(available * 0.7)) }
}

function panelKey(userId: string) {
    return `postdot:browser-panel:${userId}`
}

export function readBrowserPanelPreferences(
    userId: string,
    storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => window.localStorage
): BrowserPanelPreferences {
    try {
        const stored = JSON.parse(
            storage().getItem(panelKey(userId)) ?? 'null'
        ) as Partial<BrowserPanelPreferences> | null
        if (stored && typeof stored === 'object') {
            return {
                width:
                    Number.isFinite(stored.width) && (stored.width as number) > 0
                        ? (stored.width as number)
                        : defaultBrowserPanelPreferences.width,
                side: stored.side === 'left' ? 'left' : 'right',
                maximized: stored.maximized === true,
                autoOpen: stored.autoOpen !== false,
            }
        }
    } catch {
        // Storage may be unavailable or hold an older shape.
    }
    return defaultBrowserPanelPreferences
}

export function saveBrowserPanelPreferences(
    userId: string,
    preferences: BrowserPanelPreferences,
    storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => window.localStorage
) {
    try {
        storage().setItem(panelKey(userId), JSON.stringify(preferences))
    } catch {
        // The current layout still works when storage is unavailable.
    }
}

/**
 * Turns address-bar text into a page to open: a full http address stays, a
 * bare host gains https, and anything else becomes a web search.
 */
export function normalizeAddressInput(raw: string): string | null {
    const value = raw.trim()
    if (!value) return null
    if (/^https?:\/\//i.test(value)) {
        try {
            const url = new URL(value)
            if (url.username || url.password) return null
            return url.href
        } catch {
            return null
        }
    }
    if (
        !/\s/.test(value) &&
        /^[\w.-]+(?::\d+)?(?:[/?#]|$)/.test(value) &&
        (value.includes('.') || value.startsWith('localhost'))
    ) {
        try {
            return new URL(`https://${value}`).href
        } catch {
            return null
        }
    }
    return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`
}

// Query parameters the tab store strips before persisting (kept in sync
// with browserTabSensitiveQueryParams in the db store). The panel compares
// announced popup addresses against stored tab URLs, so both sides must
// sanitize identically or one popup looks like two different tabs.
const sensitiveTabQueryParams = new Set([
    'code',
    'state',
    'token',
    'access_token',
    'id_token',
    'refresh_token',
    'session',
    'key',
    'sig',
    'signature',
    'password',
    'auth',
    'otp',
    'magic',
])

/** The form a stored tab URL takes: no fragment, no sensitive parameters. */
export function sanitizeBrowserTabUrl(value: string): string {
    const trimmed = value.trim()
    if (trimmed === 'about:blank') return trimmed
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        return trimmed.slice(0, 2_048)
    }
    parsed.hash = ''
    const keys: string[] = []
    for (const key of parsed.searchParams.keys()) keys.push(key)
    for (const key of keys) {
        if (sensitiveTabQueryParams.has(key.toLowerCase())) parsed.searchParams.delete(key)
    }
    return parsed.href.slice(0, 2_048)
}

export function tabTitle(url: string | undefined, title: string | undefined): string {
    const trimmed = title?.trim()
    if (trimmed) return trimmed
    if (!url || url === 'about:blank') return 'New tab'
    try {
        const parsed = new URL(url)
        return parsed.host || url
    } catch {
        return url
    }
}

/** Pointer travel time: ease over 180 ms, longer for far jumps, none when rushed or reduced. */
export function pointerTravelMs(input: {
    readonly distancePx: number
    readonly sinceLastMs: number
    readonly reducedMotion: boolean
}): number {
    if (input.reducedMotion || input.sinceLastMs < 180) return 0
    return input.distancePx > 400 ? 280 : 180
}

export type BrowserActionKind =
    | 'click'
    | 'submit'
    | 'type'
    | 'press'
    | 'scroll'
    | 'open'
    | 'back'
    | 'forward'
    | 'reload'
    | 'wait'
    | 'upload'

export type BrowserTargetKind = 'button' | 'link' | 'field' | 'search' | 'element' | 'select'

export interface BrowserActionEvent {
    readonly action: BrowserActionKind | string
    readonly point?: { readonly x: number; readonly y: number }
    readonly rect?: {
        readonly x: number
        readonly y: number
        readonly width: number
        readonly height: number
    }
    readonly target?: BrowserTargetKind | string
    readonly key?: string
    readonly origin?: string
    readonly host?: string
    readonly conversationId?: string
    readonly loading?: boolean
}

export type BrowserPhase =
    | 'starting'
    | 'queued'
    | 'queue-cancelled'
    | 'live-agent'
    | 'live-acting'
    | 'yours'
    | 'paused-hold'
    | 'paused-expired'
    | 'other-tab'
    | 'busy-other-conversation'
    | 'busy-server'
    | 'reconnecting'
    | 'closed-idle'
    | 'signed-out'
    | 'labs-off'
    | 'access-lost'
    | 'still-frames'

export function deriveBrowserPhase(input: {
    readonly connected: boolean
    readonly hasState: boolean
    readonly owned: boolean
    readonly controlState?: string
    readonly pauseReason?: string | null
    readonly busyInOtherConversation?: boolean
    readonly agentActing?: boolean
    readonly closed?: boolean
    readonly signedOut?: boolean
    readonly labsOff?: boolean
    readonly accessLost?: boolean
    readonly stillFrames?: boolean
    readonly viewersFull?: boolean
    /** 1-based place in the start queue while the server is full, else 0. */
    readonly queuePosition?: number
    /** The person cancelled a queued start, so nothing is starting. */
    readonly queueCancelled?: boolean
    /** The start queue itself was full: show the busy state, not a retry loop. */
    readonly queueBusy?: boolean
}): BrowserPhase {
    if (input.accessLost) return 'access-lost'
    if (input.labsOff) return 'labs-off'
    if (input.signedOut) return 'signed-out'
    if (input.queueCancelled) return 'queue-cancelled'
    if (input.closed) return 'closed-idle'
    if (input.viewersFull || input.queueBusy) return 'busy-server'
    if (!input.connected && input.hasState) return 'reconnecting'
    if ((input.queuePosition ?? 0) > 0) return 'queued'
    if (!input.hasState && !input.stillFrames) return 'starting'
    if (input.stillFrames && !input.hasState) return 'still-frames'
    if (input.controlState === 'taken' && !input.owned) return 'other-tab'
    if (input.controlState === 'paused' && input.pauseReason === 'lease_expired' && !input.owned) {
        return 'paused-expired'
    }
    if (input.owned) return 'yours'
    if (input.busyInOtherConversation) return 'busy-other-conversation'
    if (input.agentActing) return 'live-acting'
    return 'live-agent'
}

export function browserStreamPath(projectId: string): string {
    return `/api/projects/${encodeURIComponent(projectId)}/browser/stream?profile=default`
}

export function browserStreamUrl(
    projectId: string,
    locationLike: {
        readonly protocol: string
        readonly host: string
    },
    locale?: string
): string {
    const scheme = locationLike.protocol === 'https:' ? 'wss:' : 'ws:'
    const path =
        locale && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(locale)
            ? `${browserStreamPath(projectId)}&locale=${encodeURIComponent(locale)}`
            : browserStreamPath(projectId)
    return `${scheme}//${locationLike.host}${path}`
}

export interface ViewportSize {
    readonly width: number
    readonly height: number
}

// Default context size for still frames when the sidecar reports no
// viewport and no image has decoded yet.
export const stillViewportFallback: ViewportSize = { width: 1280, height: 800 }

function positiveViewport(size: ViewportSize | undefined): ViewportSize | null {
    return size && size.width > 0 && size.height > 0 ? size : null
}

// The CSS viewport that pointer fractions map against. Still mode
// prefers the sidecar-reported emulated viewport, then the decoded
// image natural size, then the default context size; stream mode uses
// the stream state viewport, then the frame size.
export function effectiveViewportSize(input: {
    readonly stillFrames: boolean
    readonly stillViewport?: ViewportSize
    readonly streamViewport?: ViewportSize
    readonly frameSize?: ViewportSize
}): ViewportSize | null {
    const preferred = input.stillFrames ? input.stillViewport : input.streamViewport
    return (
        positiveViewport(preferred) ??
        positiveViewport(input.frameSize) ??
        (input.stillFrames ? stillViewportFallback : null)
    )
}

export function mapFractionToViewport(
    fx: number,
    fy: number,
    viewport: ViewportSize
): { x: number; y: number } {
    const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
    return {
        x: Math.round(clamp01(fx) * viewport.width),
        y: Math.round(clamp01(fy) * viewport.height),
    }
}

export function resizeMessage(width: number, height: number, dpr: number, mobile: boolean) {
    return {
        type: 'resize',
        width: Math.round(width),
        height: Math.round(height),
        dpr,
        quality: 62,
        mobile,
    }
}
