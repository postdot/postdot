import {
    browserStreamPath,
    deriveBrowserPhase,
    implicitBlockedPhases,
    mapFractionToViewport,
    normalizeAddressInput,
    resizeMessage,
    sanitizeBrowserTabUrl,
    showsTabPage,
    stillViewportFallback,
    type BrowserActionEvent,
    type BrowserPhase,
    type BrowserStreamState,
    type BrowserTab,
    type BrowserTabSet,
    type ViewportSize,
} from '@postdot/core/assistant-browser'

import { authHeaders, MobileApiError, originOf, sharedJson, type SharedConnection } from './api'

/**
 * The browser the Assistant uses on the server, seen and driven from the phone (SPEC-022). One
 * socket carries the pictures, the touches and who is in control; where a proxy refuses it, the
 * same is done with one picture a second. It knows nothing of the screen that shows it.
 */

/** What went wrong with the last thing asked. */
export type BrowserProblem = 'failed' | 'load' | 'stale' | 'held' | 'take' | 'popup'

export interface BrowserSnapshot {
    readonly connected: boolean
    readonly live: BrowserStreamState | null
    readonly tabs: BrowserTabSet | null
    /** The server no longer shows this browser to the person. */
    readonly refused: 'labs' | 'access' | null
    readonly owned: boolean
    /** Taking control interrupted the Assistant. */
    readonly pausedAssistant: boolean
    readonly hasFrame: boolean
    /** One picture a second, because the live view is out of reach. */
    readonly still: boolean
    readonly queuePosition: number
    readonly queueCancelled: boolean
    readonly queueBusy: boolean
    readonly closedIdle: boolean
    readonly signedOut: boolean
    readonly viewersFull: boolean
    readonly otherConversationUntil: number
    readonly watching: boolean
    readonly asked: boolean
    readonly action: { readonly event: BrowserActionEvent; readonly at: number } | null
    readonly problem: BrowserProblem | null
    /** Tabs a site opened behind the page, not visited yet. */
    readonly unseen: ReadonlySet<number>
}

/** A picture of the page: the bytes of the stream, or the text of a still one. */
export type BrowserFrame = Uint8Array | string

export interface BrowserSocket {
    readonly readyState: number
    binaryType?: string
    onopen: (() => void) | null
    onmessage: ((event: { data?: unknown }) => void) | null
    onerror: (() => void) | null
    onclose: (() => void) | null
    send(data: string): void
    close(): void
}

interface StillFrame {
    readonly image?: string
    readonly url?: string
    readonly origin?: string
    readonly security?: string
    readonly viewport?: ViewportSize
    readonly leaseToken?: string
    readonly control?: BrowserStreamState['control']
}

export interface BrowserViewOptions {
    readonly connection: SharedConnection
    readonly projectId: string
    /** The tabs belong to a conversation, or to the project outside of one. */
    readonly conversationId: string | null
    /** The browser of a bot: one page, in a session of its own. */
    readonly session?: string | undefined
    readonly locale: string
    readonly onFrame: (frame: BrowserFrame) => void
    readonly openSocket?: (url: string, headers: Record<string, string>) => BrowserSocket
    readonly request?: typeof sharedJson
}

const OPEN = 1
const ACTING_MS = 4_000
const HEARTBEAT_MS = 20_000
const TAKE_MS = 6_000
const RECORD_MS = 900
/** A line that drops for a moment must not cost the person the form they were filling. */
const RETAKE_MS = 60_000
/** A page can take this long to answer when the server sends one picture at a time. */
const STILL_MS = 30_000
const BLANK = 'about:blank'

/** React Native takes headers with a socket, which the type of the web does not say. */
const nativeSocket = (url: string, headers: Record<string, string>): BrowserSocket => {
    const Native = WebSocket as unknown as new (
        url: string,
        protocols: undefined,
        options: { readonly headers: Record<string, string> }
    ) => BrowserSocket
    return new Native(url, undefined, { headers })
}

const START: BrowserSnapshot = {
    connected: false,
    live: null,
    tabs: null,
    refused: null,
    owned: false,
    pausedAssistant: false,
    hasFrame: false,
    still: false,
    queuePosition: 0,
    queueCancelled: false,
    queueBusy: false,
    closedIdle: false,
    signedOut: false,
    viewersFull: false,
    otherConversationUntil: 0,
    watching: false,
    asked: false,
    action: null,
    problem: null,
    unseen: new Set(),
}

const RECONNECTED = {
    queuePosition: 0,
    queueCancelled: false,
    queueBusy: false,
    closedIdle: false,
    viewersFull: false,
} satisfies Partial<BrowserSnapshot>

export const isActing = (now: BrowserSnapshot, assistantBusy: boolean, at = Date.now()) =>
    assistantBusy || (now.action !== null && at - now.action.at < ACTING_MS)

export function browserPhase(
    now: BrowserSnapshot,
    assistantBusy: boolean,
    at = Date.now()
): BrowserPhase {
    const control = now.live?.control
    return deriveBrowserPhase({
        connected: now.connected || now.still,
        hasState: now.live !== null,
        owned: now.owned,
        controlState: control?.state,
        pauseReason: control?.pauseReason,
        busyInOtherConversation:
            !now.watching &&
            (now.otherConversationUntil > at || control?.busyInOtherConversation === true),
        agentActing: isActing(now, assistantBusy, at),
        closed: now.closedIdle,
        signedOut: now.signedOut,
        labsOff: now.refused === 'labs',
        accessLost: now.refused === 'access',
        stillFrames: now.still,
        viewersFull: now.viewersFull,
        queuePosition: now.queuePosition,
        queueCancelled: now.queueCancelled,
        queueBusy: now.queueBusy,
    })
}

export type BrowserView = ReturnType<typeof createBrowserView>

export function createBrowserView({
    connection,
    projectId,
    conversationId,
    session,
    locale,
    onFrame,
    openSocket = nativeSocket,
    request: ask = sharedJson,
}: BrowserViewOptions) {
    const profile = session ?? 'default'
    const project = `/api/projects/${encodeURIComponent(projectId)}/browser`
    const tabsPath =
        conversationId === null
            ? `${project}/tabs`
            : `/api/assistant/conversations/${encodeURIComponent(conversationId)}/browser/tabs`
    /** A bot has one page and no list of them: what would be kept of its tabs is that page. */
    const request: typeof sharedJson = (server, path, init, timeout) => {
        if (session === undefined || !path.startsWith(tabsPath))
            return ask(server, path, init, timeout)
        const tab = { ordinal: 0, url: now.live?.url ?? BLANK, title: now.live?.title ?? '' }
        return Promise.resolve(init.method === 'PATCH' ? tab : { activeOrdinal: 0, tabs: [tab] })
    }
    const streamUrl = `${connection.serverUrl.replace(/^http/i, 'ws')}${browserStreamPath(projectId, profile)}&locale=${encodeURIComponent(locale)}`
    const clientId = `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

    let now = START
    const listeners = new Set<() => void>()
    const set = (change: Partial<BrowserSnapshot>) => {
        now = { ...now, ...change }
        for (const listener of listeners) listener()
    }

    let running = false
    /** Nothing opens the socket again but the person. */
    let resting = false
    let assistantBusy = false
    let socket: BrowserSocket | null = null
    let attempts = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    let heartbeat: ReturnType<typeof setInterval> | undefined
    let stillPoll: ReturnType<typeof setInterval> | undefined
    let record: ReturnType<typeof setTimeout> | undefined
    let recorded = ''
    let token: string | null = null
    let ticket: string | null = null
    let droppedInControlAt = 0
    let size: { width: number; height: number; scale: number } | null = null
    let visible = true
    let landed = false
    let popupsMoving = 0
    let tabsReadAt = 0
    const waiters = new Set<(taken: boolean) => void>()
    const popups = new Set<string>()
    /** Still pictures: each command leaves after the one before, as the person did them. */
    let stillQueue: Promise<unknown> = Promise.resolve()

    const phase = () => browserPhase(now, assistantBusy)
    const fail = (problem: BrowserProblem) => set({ problem })
    const liveUrl = () => now.live?.url
    const activeTab = () =>
        now.tabs?.tabs.find(({ ordinal }) => ordinal === now.tabs?.activeOrdinal) ?? null

    function send(message: Record<string, unknown>): boolean {
        if (socket === null || socket.readyState !== OPEN) return false
        socket.send(JSON.stringify(message))
        return true
    }

    // --- Who is in control

    function setToken(next: string | null) {
        token = next
        clearInterval(heartbeat)
        if (next !== null)
            heartbeat = setInterval(() => {
                if (now.still) void still('heartbeat').catch(() => undefined)
                else send({ type: 'heartbeat' })
            }, HEARTBEAT_MS)
        const owned = next !== null && now.live?.control?.state === 'taken'
        set({ owned, ...(owned ? {} : { pausedAssistant: false }) })
    }

    function settleTake(taken: boolean) {
        const waiting = [...waiters]
        waiters.clear()
        for (const settle of waiting) settle(taken)
    }

    function setLive(live: BrowserStreamState) {
        const taken = live.control?.state === 'taken'
        const mine = taken && token !== null && live.control?.ownedByCaller !== false
        now = {
            ...now,
            live,
            owned: now.still ? mine : taken && token !== null,
            ...(live.url === undefined ? {} : { closedIdle: false }),
            ...(live.loading === false ? { asked: false } : {}),
        }
        if (!now.owned && token !== null) return setToken(null)
        set({})
    }

    function take(): Promise<boolean> {
        if (now.owned) return Promise.resolve(true)
        const interrupts = isActing(now, assistantBusy)
        set({ problem: null })
        const taken = (ok: boolean) => {
            if (ok && interrupts) set({ pausedAssistant: true })
            return ok
        }
        if (now.still)
            return still('take').then(
                () => taken(true),
                () => {
                    fail('take')
                    return false
                }
            )
        return new Promise(resolve => {
            const settle = (ok: boolean) => {
                clearTimeout(timer)
                waiters.delete(settle)
                resolve(taken(ok))
            }
            const timer = setTimeout(() => {
                fail('take')
                settle(false)
            }, TAKE_MS)
            waiters.add(settle)
            if (!send({ type: 'take' })) {
                fail('take')
                settle(false)
            }
        })
    }

    function release() {
        droppedInControlAt = 0
        if (now.still)
            void still('release')
                .then(() => setToken(null))
                .catch(() => fail('failed'))
        else {
            send({ type: 'release' })
            setToken(null)
        }
    }

    function resume() {
        if (now.still) void still('resume').catch(() => fail('failed'))
        else send({ type: 'resume' })
    }

    /** What a touch on the page does first. It never takes the browser from an Assistant at work. */
    async function forInput(act: () => void) {
        if (now.owned) return act()
        if (implicitBlockedPhases.has(phase()) || isActing(now, assistantBusy)) return
        if (await take()) act()
    }

    // --- One picture a second

    async function still(action: string, input: Record<string, unknown> = {}): Promise<void> {
        const frame = (await request(
            connection,
            '/api/assistant/browser',
            {
                method: 'POST',
                withOrigin: true,
                body: {
                    ...input,
                    projectId,
                    profile,
                    action,
                    clientId,
                    ...(token !== null && action !== 'take' && action !== 'resume'
                        ? { leaseToken: token }
                        : {}),
                },
            },
            STILL_MS
        )) as StillFrame
        if (!running || !now.still) return
        if (frame.image !== undefined) {
            onFrame(frame.image)
            now = { ...now, hasFrame: true }
        }
        if (frame.leaseToken !== undefined) token = frame.leaseToken
        const { image: _image, leaseToken: _token, ...live } = frame
        setLive({ ...now.live, ...live, loading: false })
        if (frame.leaseToken !== undefined) setToken(frame.leaseToken)
        settled()
    }

    const stillInput = (action: string, input: Record<string, unknown>) => {
        stillQueue = stillQueue.then(() => still(action, input)).catch(() => undefined)
    }

    /** A drag is many small steps, and each command takes a while: those that wait go as one. */
    let stillScroll = 0
    function scrollStill(delta: number) {
        const waiting = stillScroll !== 0
        stillScroll += delta
        if (waiting) return
        stillQueue = stillQueue
            .then(() => {
                const whole = stillScroll
                stillScroll = 0
                return whole === 0 ? undefined : still('scroll', { delta: whole })
            })
            .catch(() => undefined)
    }

    function beginStill() {
        set({ still: true })
        const look = () => void still('screenshot').catch(() => undefined)
        look()
        clearInterval(stillPoll)
        stillPoll = setInterval(() => visible && look(), 1_000)
    }

    // --- The socket

    function connect() {
        clearTimeout(retry)
        if (!running || resting) return
        const before = socket
        socket = null
        before?.close()
        popups.clear()
        ticket = null
        set(RECONNECTED)
        const opened = openSocket(streamUrl, {
            ...authHeaders(connection.credentials),
            ...originOf(connection.serverUrl),
        })
        socket = opened
        opened.binaryType = 'arraybuffer'
        opened.onopen = () => {
            if (socket !== opened) return
            set({ connected: true })
            send({ type: 'visibility', visible })
            sendSize()
        }
        opened.onmessage = ({ data }) => {
            if (socket !== opened) return
            if (typeof data === 'string') return readMessage(data)
            if (data instanceof ArrayBuffer) readFrame(data)
        }
        let over = false
        const dropped = () => {
            if (over || socket !== opened) return
            over = true
            socket = null
            if (now.owned) droppedInControlAt = Date.now()
            // The browser may have started again meanwhile, on an empty page.
            landed = false
            if (!now.still) setToken(null)
            settleTake(false)
            set({ connected: false })
            if (!running || resting || now.refused !== null) return
            if (!now.hasFrame && attempts >= 1 && !now.still) beginStill()
            retry = setTimeout(connect, Math.min(15_000, 1_000 * 2 ** Math.min(attempts, 4)))
            attempts += 1
        }
        opened.onerror = dropped
        opened.onclose = dropped
    }

    function rest() {
        resting = true
        clearTimeout(retry)
        const open = socket
        socket = null
        open?.close()
        setToken(null)
        set({ connected: false })
    }

    function reconnect() {
        attempts = 0
        resting = false
        clearInterval(stillPoll)
        set({ still: false, signedOut: false, problem: null })
        connect()
    }

    function readFrame(data: ArrayBuffer) {
        if (data.byteLength < 5) return
        send({ type: 'ack', seq: new DataView(data).getUint32(0, true) })
        // A copy, not a view: Skia reads the whole buffer behind an array, number included.
        onFrame(new Uint8Array(data.slice(4)))
        if (!now.hasFrame) set({ hasFrame: true })
    }

    function readMessage(text: string) {
        let message: Record<string, unknown>
        try {
            message = JSON.parse(text) as Record<string, unknown>
        } catch {
            return
        }
        const words = (value: unknown) => (typeof value === 'string' ? value : undefined)
        switch (message.type) {
            case 'queue': {
                ticket = message.state === 'queued' ? (words(message.ticket) ?? ticket) : null
                const place = typeof message.position === 'number' ? message.position : 1
                set({ queuePosition: message.state === 'queued' ? Math.max(1, place) : 0 })
                if (message.state !== 'busy' && message.state !== 'cancelled') return
                rest()
                return set(
                    message.state === 'busy' ? { queueBusy: true } : { queueCancelled: true }
                )
            }
            case 'state': {
                // Only now is the line good: a server that answers may still not reach the page.
                attempts = 0
                let stillLease: string | null = null
                if (now.still) {
                    clearInterval(stillPoll)
                    now = { ...now, still: false }
                    if (token !== null) {
                        stillLease = token
                        setToken(null)
                    }
                }
                setLive(message as BrowserStreamState)
                if (stillLease !== null) {
                    void request(
                        connection,
                        '/api/assistant/browser',
                        {
                            method: 'POST',
                            withOrigin: true,
                            body: {
                                projectId,
                                profile,
                                action: 'release',
                                clientId,
                                leaseToken: stillLease,
                            },
                        },
                        STILL_MS
                    )
                        .then(() => {
                            if (
                                running &&
                                !now.still &&
                                !now.owned &&
                                !isActing(now, assistantBusy)
                            )
                                void take()
                        })
                        .catch(() => undefined)
                } else if (droppedInControlAt > 0) {
                    const free = now.live?.control?.state !== 'taken'
                    const recent = Date.now() - droppedInControlAt < RETAKE_MS
                    droppedInControlAt = 0
                    if (free && recent && !isActing(now, assistantBusy)) void take()
                }
                return settled()
            }
            case 'control': {
                const lease = words(message.leaseToken)
                if (lease !== undefined) token = lease
                if (typeof message.control === 'object' && message.control !== null)
                    setLive({
                        ...now.live,
                        control: message.control as BrowserStreamState['control'],
                    })
                if (lease !== undefined) {
                    setToken(lease)
                    settleTake(true)
                }
                return
            }
            case 'action': {
                const event = message as unknown as BrowserActionEvent
                const elsewhere =
                    event.conversationId !== undefined &&
                    conversationId !== null &&
                    event.conversationId !== conversationId
                if (elsewhere)
                    return set({ watching: false, otherConversationUntil: Date.now() + 10_000 })
                set({ action: { event, at: Date.now() } })
                if (Date.now() - tabsReadAt > 2_000) void readTabs()
                return
            }
            case 'popup': {
                const url = words(message.url)
                if (url === undefined) return
                if (message.phase === 'closed') return popupClosed(url, words(message.openerUrl))
                return void popupOpened(url, words(message.title), message.background === true)
            }
            case 'notice':
                return fail('popup')
            case 'closed':
                return set({ closedIdle: true })
            case 'error':
                return readError(words(message.code))
        }
    }

    function readError(code: string | undefined) {
        if (code === undefined || code === 'STREAM_DISCONNECTED') return
        if (code === 'VIEWERS_FULL') return set({ viewersFull: true })
        if (code === 'LEASE_HELD_BY_OTHER') {
            settleTake(false)
            return fail('held')
        }
        fail(code === 'NAVIGATION_FAILED' ? 'load' : code === 'STALE_CONTROL' ? 'stale' : 'failed')
    }

    // --- The tabs

    async function readTabs() {
        tabsReadAt = Date.now()
        try {
            const tabs = (await request(connection, tabsPath, { method: 'GET' })) as BrowserTabSet
            if (running) setTabs(tabs)
            settled()
        } catch (caught) {
            const status = caught instanceof MobileApiError ? caught.status : 0
            if (!running || (status !== 403 && status !== 404)) return
            set({ refused: status === 403 ? 'labs' : 'access' })
            rest()
        }
    }

    function setTabs(tabs: BrowserTabSet) {
        const unseen = new Set(now.unseen)
        if (tabs.activeOrdinal !== null) unseen.delete(tabs.activeOrdinal)
        set({ tabs, refused: null, unseen })
    }

    const tabBody = (url: string, title?: string) => ({
        url,
        ...(title === undefined ? {} : { title }),
        ...(conversationId === null ? {} : { projectId }),
    })

    const createTab = (body: Record<string, unknown>) =>
        request(connection, tabsPath, { method: 'POST', body })

    async function ensureTab(url: string, title?: string) {
        if (now.tabs?.activeOrdinal != null) return
        await createTab(tabBody(url, title)).catch(() => undefined)
        await readTabs()
    }

    async function navigate(url: string): Promise<void> {
        set({ problem: null })
        if (!(await take())) return
        set({ asked: true })
        if (!now.still) return void send({ type: 'navigate', url })
        await still('open', { url }).catch(() => {
            set({ asked: false })
            fail('load')
        })
    }

    async function activate(tab: BrowserTab) {
        let shown = false
        try {
            const tabs = (await request(connection, `${tabsPath}/${tab.ordinal}/activate`, {
                method: 'POST',
            })) as BrowserTabSet
            setTabs(tabs)
            if (tabs.materializeError !== undefined) fail('failed')
            // The server opened the page: asking again would reload it in the middle of a sign-in.
            shown = tabs.materialization === 'navigated'
        } catch {
            // The page itself can still be opened.
        }
        if (!shown && !showsTabPage(liveUrl(), tab.url)) await navigate(tab.url)
    }

    async function closeTab(tab: BrowserTab) {
        const wasActive = tab.ordinal === now.tabs?.activeOrdinal
        try {
            const tabs = (await request(connection, `${tabsPath}/${tab.ordinal}`, {
                method: 'DELETE',
            })) as BrowserTabSet
            setTabs(tabs)
            if (!wasActive) return
            const next = activeTab()?.url ?? BLANK
            if (!showsTabPage(liveUrl(), next)) await navigate(next)
        } catch {
            fail('failed')
        }
    }

    async function newTab(): Promise<void> {
        try {
            await createTab(tabBody(BLANK))
            await readTabs()
            await navigate(BLANK)
        } catch {
            fail('failed')
        }
    }

    /** A page the site opened is a tab like the others. The server already shows it. */
    async function popupOpened(url: string, title: string | undefined, background: boolean) {
        const key = sanitizeBrowserTabUrl(url)
        if (popups.has(key)) return
        popups.add(key)
        popupsMoving += 1
        const mark = (ordinal: number) => set({ unseen: new Set(now.unseen).add(ordinal) })
        try {
            const known = now.tabs?.tabs.find(tab => tab.url === key)
            if (known !== undefined) {
                if (known.ordinal === now.tabs?.activeOrdinal) return
                if (background) mark(known.ordinal)
                else await activate(known)
                return
            }
            const made = (await createTab({
                ...tabBody(url, title),
                source: 'popup',
                ...(background ? { activate: false } : {}),
            })) as { readonly tab?: BrowserTab }
            if (background && made.tab !== undefined) mark(made.tab.ordinal)
            await readTabs()
        } catch {
            popups.delete(key)
            fail('failed')
        } finally {
            popupsMoving -= 1
        }
    }

    function popupClosed(url: string, openerUrl: string | undefined) {
        const key = sanitizeBrowserTabUrl(url)
        popups.delete(key)
        const closed = now.tabs?.tabs.find(tab => tab.url === key)
        const opener =
            openerUrl === undefined
                ? undefined
                : now.tabs?.tabs.find(tab => tab.url === sanitizeBrowserTabUrl(openerUrl))
        if (closed === undefined || closed.ordinal !== now.tabs?.activeOrdinal || !opener)
            return void readTabs()
        popupsMoving += 1
        void activate(opener).finally(() => {
            popupsMoving -= 1
        })
    }

    /** After each state: opens the tab the person left, then keeps its address up to date. */
    function settled() {
        const tab = activeTab()
        const live = now.live
        if (tab === null || live?.url === undefined) return
        if (!landed) {
            landed = true
            const free = live.control?.state !== 'taken' && !isActing(now, assistantBusy)
            if (free && tab.url !== BLANK && !showsTabPage(live.url, tab.url))
                return void navigate(tab.url)
        }
        if (popupsMoving > 0) return
        const { url } = live
        // A browser that just started shows nothing: that is not where the tab is.
        if (url === BLANK && tab.url !== BLANK) return
        const title = live.title || undefined
        if (showsTabPage(url, tab.url) && (title === undefined || title === tab.title)) return
        const key = `${tab.ordinal} ${url} ${title ?? ''}`
        if (recorded === key) return
        clearTimeout(record)
        record = setTimeout(() => {
            if (popupsMoving > 0 || activeTab()?.ordinal !== tab.ordinal) return
            recorded = key
            request(connection, `${tabsPath}/${tab.ordinal}`, {
                method: 'PATCH',
                body: { url, title },
            }).then(
                updated => {
                    const kept = updated as BrowserTab
                    if (now.tabs !== null)
                        set({
                            tabs: {
                                ...now.tabs,
                                tabs: now.tabs.tabs.map(item =>
                                    item.ordinal === kept.ordinal ? kept : item
                                ),
                            },
                        })
                },
                () => {
                    recorded = ''
                }
            )
        }, RECORD_MS)
    }

    // --- The page

    const viewport = (): ViewportSize => now.live?.viewport ?? size ?? { ...stillViewportFallback }

    function sendSize() {
        if (size !== null) send(resizeMessage(size.width, size.height, size.scale, true))
    }

    function press(key: string) {
        if (now.still) return stillInput('press', { key })
        for (const at of ['down', 'up']) send({ type: 'key', key, code: key, phase: at })
    }

    return {
        snapshot: () => now,
        subscribe(listener: () => void) {
            listeners.add(listener)
            return () => void listeners.delete(listener)
        },
        start() {
            running = true
            void readTabs()
            connect()
        },
        stop() {
            running = false
            clearTimeout(retry)
            clearTimeout(record)
            clearInterval(heartbeat)
            clearInterval(stillPoll)
            settleTake(false)
            if (now.still && token !== null) void still('release').catch(() => undefined)
            const open = socket
            socket = null
            open?.close()
        },
        take: () => void take(),
        release,
        resume,
        reconnect,
        activate,
        closeTab,
        newTab,
        /** The conversation is at work: a touch must not take the browser from it. */
        setAssistantBusy(busy: boolean) {
            assistantBusy = busy
        },
        /** The person watches a browser that another conversation uses. */
        watch: () => set({ watching: true }),
        forgetProblem: () => set({ problem: null }),
        /** The phone was put away, or taken out again. */
        setVisible(next: boolean) {
            visible = next
            if (!send({ type: 'visibility', visible }) && next && running && !resting) {
                attempts = 0
                connect()
            } else if (next && token !== null) send({ type: 'heartbeat' })
        },
        resize(width: number, height: number, scale: number) {
            if (size?.width === width && size.height === height) return
            size = { width, height, scale }
            sendSize()
        },
        async open(typed: string): Promise<void> {
            const url = normalizeAddressInput(typed)
            if (url === null) return
            await ensureTab(url)
            await navigate(url)
        },
        async openLastPage(): Promise<void> {
            const url = liveUrl()
            if (url === undefined || url === BLANK) return
            await ensureTab(url, now.live?.title)
            if (!showsTabPage(liveUrl(), url)) await navigate(url)
        },
        async history(direction: 'back' | 'forward'): Promise<void> {
            if (!(await take())) return
            set({ asked: true })
            if (!now.still) return void send({ type: 'history', direction })
            await still(direction).catch(() => fail('failed'))
            set({ asked: false })
        },
        async reloadOrStop(): Promise<void> {
            const stops = now.asked || now.live?.loading === true
            if (!stops && !(await take())) return
            set({ asked: !stops })
            const action = stops ? 'stop' : 'reload'
            if (!now.still) return void send({ type: action })
            await still(action).catch(() => fail('failed'))
            set({ asked: false })
        },
        /** Where a finger touched, from 0 to 1 of the page's width and height. */
        tap(fx: number, fy: number) {
            void forInput(() => {
                const point = mapFractionToViewport(fx, fy, viewport())
                if (now.still) return stillInput('click', point)
                for (const event of ['mousePressed', 'mouseReleased'])
                    send({ type: 'pointer', event, ...point, button: 'left', clickCount: 1 })
            })
        },
        /** How far the page goes under the finger, as parts of its width and height. */
        scroll(fx: number, fy: number, dx: number, dy: number) {
            const { width, height } = viewport()
            const far = (value: number) => Math.max(-2_000, Math.min(2_000, Math.round(value)))
            const deltaX = far(dx * width)
            const deltaY = far(dy * height)
            if (deltaX === 0 && deltaY === 0) return
            void forInput(() => {
                if (now.still) return scrollStill(deltaY)
                const point = mapFractionToViewport(fx, fy, { width, height })
                send({ type: 'wheel', ...point, deltaX, deltaY })
            })
        },
        type({ erase, write }: { readonly erase: number; readonly write: string }) {
            if (!now.owned) return
            for (let step = 0; step < erase; step += 1) press('Backspace')
            if (write === '') return
            if (now.still) return stillInput('type', { text: write })
            // One letter goes as a key: some pages only listen to those.
            if (write.length > 1) return void send({ type: 'insert-text', text: write })
            send({ type: 'key', key: write, phase: 'down', text: write })
            send({ type: 'key', key: write, phase: 'up' })
        },
        press(key: 'Enter' | 'Backspace') {
            if (now.owned) press(key)
        },
        async cancelStart(): Promise<void> {
            const waiting = ticket
            ticket = null
            rest()
            set({ queueCancelled: true, queuePosition: 0 })
            if (waiting === null) return
            await request(connection, `${project}/sessions/queue/cancel`, {
                method: 'POST',
                body: { ticket: waiting },
            }).catch(() => undefined)
        },
        /** Forgets every account this project's browser is signed in to. */
        async signOut(): Promise<void> {
            try {
                await request(connection, `${project}/sessions/${profile}/clear`, {
                    method: 'POST',
                    body: { confirm: true },
                })
            } catch {
                return fail('failed')
            }
            clearInterval(stillPoll)
            rest()
            set({ signedOut: true, still: false, hasFrame: false, live: null })
        },
        async signInAgain(): Promise<void> {
            landed = false
            reconnect()
            await readTabs()
        },
    }
}
