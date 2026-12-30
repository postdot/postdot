/**
 * What a client of the Assistant's browser shares with the others (SPEC-022): the shape of the
 * stream, the words typed in the address, the states the person is told about.
 */
export interface BrowserTab {
    readonly ordinal: number
    readonly url: string
    readonly title: string
}

export interface BrowserTabSet {
    readonly activeOrdinal: number | null
    readonly tabs: readonly BrowserTab[]
    readonly materialization?: string
    readonly materializeError?: string
}

/** What the focused field of the page takes. A phone opens its keyboard for it. */
export type BrowserTypingField =
    | 'text'
    | 'password'
    | 'email'
    | 'url'
    | 'tel'
    | 'number'
    | 'search'
    | 'multiline'

export interface BrowserStreamState {
    readonly control?: {
        readonly state?: string
        readonly epoch?: number
        readonly leaseTimeoutMs?: number
        readonly pauseReason?: string | null
        readonly busy?: boolean
        readonly busyInOtherConversation?: boolean
        readonly ownedByCaller?: boolean
    }
    readonly url?: string
    readonly origin?: string
    readonly security?: string
    readonly title?: string
    readonly loading?: boolean
    readonly canBack?: boolean
    readonly canForward?: boolean
    readonly favicon?: string
    /** Only on a phone's surface, and absent from an older browser container. */
    readonly typing?: BrowserTypingField | null
    readonly viewport?: { readonly width: number; readonly height: number }
    readonly capture?: {
        readonly width: number
        readonly height: number
        readonly quality?: number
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

/** Whether the live page is the one a tab stands for: a tab keeps its address without the rest. */
export function showsTabPage(live: string | undefined, tabUrl: string): boolean {
    return live !== undefined && sanitizeBrowserTabUrl(live) === sanitizeBrowserTabUrl(tabUrl)
}

/** `blank` names a tab that shows no page yet. */
export function tabTitle(
    url: string | undefined,
    title: string | undefined,
    blank: string
): string {
    const trimmed = title?.trim()
    if (trimmed) return trimmed
    if (!url || url === 'about:blank') return blank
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

/** In these a touch on the page does not take control: the person has to ask for it. */
export const implicitBlockedPhases: ReadonlySet<BrowserPhase> = new Set<BrowserPhase>([
    'live-acting',
    'starting',
    'queued',
    'queue-cancelled',
    'reconnecting',
    'other-tab',
    'busy-other-conversation',
    'busy-server',
    'signed-out',
    'labs-off',
    'access-lost',
    'closed-idle',
])

export function browserStreamPath(projectId: string, session = 'default'): string {
    return `/api/projects/${encodeURIComponent(projectId)}/browser/stream?profile=${encodeURIComponent(session)}`
}

export function browserStreamUrl(
    projectId: string,
    locationLike: {
        readonly protocol: string
        readonly host: string
    },
    locale?: string,
    session = 'default'
): string {
    const scheme = locationLike.protocol === 'https:' ? 'wss:' : 'ws:'
    const path =
        locale && /^[a-z]{2}(-[A-Za-z]{2})?$/.test(locale)
            ? `${browserStreamPath(projectId, session)}&locale=${encodeURIComponent(locale)}`
            : browserStreamPath(projectId, session)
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

/** The person's own browser (SPEC-031), in place of a session name. */
export const lentTabProfile = '@lent-tab'

export const lentTabActions = [
    'read',
    'open',
    'click',
    'submit',
    'type',
    'press',
    'upload',
    'wait',
    'screenshot',
    'switch',
] as const

export type LentTabAction = (typeof lentTabActions)[number]

/**
 * One page, as it was when something was decided about it: the tab, the address, and a name the
 * extension gives to each document.
 */
export interface LentTabPage {
    readonly tab: number
    readonly url: string
    readonly document: string
}

/** An address without its fragment, which moves inside one page. */
const addressOf = (url: string) => url.split('#', 1)[0]
export const isSameAddress = (one: string, other: string) => addressOf(one) === addressOf(other)
export const isSamePage = (one: LentTabPage, other: LentTabPage | null) =>
    other !== null &&
    one.tab === other.tab &&
    one.document === other.document &&
    isSameAddress(one.url, other.url)

/** What the server may ask of a lent tab. `probe` only looks at what an action would do. */
export interface LentTabOrder {
    readonly id: string
    readonly action: LentTabAction | 'probe'
    /** The action a probe is about. */
    readonly of?: 'click' | 'submit' | 'press' | 'open' | 'type' | 'upload'
    readonly ref?: string
    readonly x?: number
    readonly y?: number
    readonly text?: string
    readonly key?: string
    readonly url?: string
    /** The number of a tab, as an answer gave it. */
    readonly tab?: number
    readonly media?: {
        readonly projectId: string
        readonly assetId: string
        readonly fileName: string
    }
    /** The page this was decided for: on any other, nothing is done. */
    readonly page?: LentTabPage
    /** The person allowed it on a card. */
    readonly approved?: boolean
    /** The name of the control on that card: another name now means another control. */
    readonly expectedLabel?: string
}

/** Why a lent tab did nothing. Closed, so no page can write into it. */
export const lentTabRefusals = [
    'needs_approval',
    'changed',
    'not_found',
    'person_active',
    'other_site',
    'private_field',
    'not_a_field',
    'not_in_front',
    'site_off',
    'payment',
    'no_page',
    'moved',
    'covered',
    'unsent',
    'pdf',
    'unreadable',
    'failed',
] as const

export type LentTabRefusal = (typeof lentTabRefusals)[number]

export interface LentTabAnswer {
    readonly url: string
    readonly title: string
    readonly text?: string
    readonly controls?: string
    /** A JPEG in base64, one pixel for one pixel of the page. */
    readonly image?: string
    readonly wouldSubmit?: boolean
    readonly targetLabel?: string
    readonly targetKind?: 'submit-button' | 'enter-in-form' | 'post-shortcut'
    /** What the control does that cannot be undone, or that is for the person. */
    readonly risk?: 'destructive' | 'payment'
    /** A probe of an address: the page itself has a link to it. */
    readonly linked?: boolean
    /** After an action: what it changed on the page, as far as can be seen. */
    readonly seen?: string
    /** The page that answered; its address is `url`. */
    readonly page?: Omit<LentTabPage, 'url'>
    /** The tabs the Assistant may use, when there are several. */
    readonly tabs?: readonly {
        readonly tab: number
        readonly url: string
        readonly title: string
        readonly current: boolean
    }[]
}
