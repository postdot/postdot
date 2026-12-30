import {
    type BrowserActionEvent,
    type BrowserPhase,
    type BrowserStreamState,
    type BrowserTab,
    type BrowserTabSet,
    browserStreamUrl,
    deriveBrowserPhase,
    effectiveViewportSize,
    implicitBlockedPhases,
    mapFractionToViewport,
    normalizeAddressInput,
    pointerTravelMs,
    resizeMessage,
    sanitizeBrowserTabUrl,
    showsTabPage,
    tabTitle,
} from '@postdot/core/assistant-browser'
import type { TypedChange } from '@postdot/core/typed-text'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { ArrowLeftIcon } from '@solar-icons/react/linear/arrow-left'
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { CursorIcon } from '@solar-icons/react/linear/cursor'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { HandIcon } from '@solar-icons/react/linear/hand'
import { LockIcon } from '@solar-icons/react/linear/lock'
import { LockUnlockedIcon } from '@solar-icons/react/linear/lock-unlocked'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { MaximizeIcon } from '@solar-icons/react/linear/maximize'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { MinimizeIcon } from '@solar-icons/react/linear/minimize'
import { PauseIcon } from '@solar-icons/react/linear/pause'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { SidebarIcon } from '@solar-icons/react/linear/sidebar'
import { UserIcon } from '@solar-icons/react/linear/user'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { BrowserPageKeyboard } from '@/components/browser-page-keyboard'
import { createBrowserInputQueue, getBrowserTabClientId } from '@/lib/assistant-browser-queue'
import { browserPanelLimits, clampBrowserWidth } from '@/lib/browser-panel'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

class PanelFetchError extends Error {
    constructor(
        message: string,
        readonly status: number,
        readonly code?: string
    ) {
        super(message)
    }
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path, { credentials: 'same-origin', ...init })
    if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
            error?: { code?: string; message?: string }
        }
        throw new PanelFetchError(
            body.error?.message ?? m.assistant_browser_error(),
            response.status,
            body.error?.code
        )
    }
    return (await response.json()) as T
}

type FallbackFrame = {
    readonly image?: string
    readonly url?: string
    readonly origin?: string
    readonly security?: string
    readonly viewport?: { readonly width: number; readonly height: number }
    readonly leaseToken?: string
    readonly control?: BrowserStreamState['control']
}

function captionForAction(event: BrowserActionEvent): string {
    switch (event.action) {
        case 'open':
            return event.host
                ? m.browser_caption_opened({ host: event.host })
                : m.browser_caption_opened({ host: event.origin ?? '' })
        case 'click':
            if (event.target === 'button') return m.browser_caption_clicked_button()
            if (event.target === 'link') return m.browser_caption_clicked_link()
            if (event.target === 'field' || event.target === 'search' || event.target === 'select')
                return m.browser_caption_clicked_field()
            return m.browser_caption_clicked()
        case 'submit':
            return m.browser_caption_submitted()
        case 'type':
            if (event.target === 'search') return m.browser_caption_typed_search()
            if (event.target === 'field') return m.browser_caption_typed_field()
            return m.browser_caption_typed()
        case 'scroll':
            return m.browser_caption_scrolled()
        case 'wait':
            return m.browser_caption_waiting()
        case 'back':
            return m.browser_caption_back()
        case 'forward':
            return m.browser_caption_forward()
        case 'reload':
            return m.browser_caption_reloaded()
        case 'upload':
            return m.browser_caption_uploaded()
        case 'press':
            return m.browser_caption_pressed({ key: event.key ?? 'Enter' })
        default:
            return m.browser_caption_clicked()
    }
}

interface PointerOverlay {
    readonly x: number
    readonly y: number
    readonly key: number
    readonly transitionMs: number
    readonly pulse: boolean
}

interface RectOverlay {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly key: number
}

/** Drag and keyboard resize for the split boundary (the one structural edge). */
export function BrowserPanelSeparator({
    available,
    width,
    side,
}: {
    readonly available: number
    readonly width: number
    readonly side: 'left' | 'right'
}) {
    const workspace = useAssistantWorkspace()
    const dragStart = useRef<{ readonly x: number; readonly width: number } | null>(null)
    const { minimum, maximum } = browserPanelLimits(available)
    function resize(value: number) {
        if (available <= 0) return
        workspace.updateBrowserPreferences({
            ...workspace.browserPreferences,
            width: clampBrowserWidth(value, available),
        })
    }
    return (
        <div
            role="separator"
            tabIndex={0}
            aria-label={m.browser_resize()}
            aria-controls="assistant-browser-panel"
            aria-orientation="vertical"
            aria-valuemin={minimum}
            aria-valuemax={maximum}
            aria-valuenow={Math.round(width)}
            data-browser-separator="true"
            className="group flex w-2 shrink-0 cursor-col-resize touch-none items-stretch justify-center bg-surface-canvas focus-visible:outline-2 focus-visible:outline-primary"
            onKeyDown={event => {
                const onLeft = side === 'left'
                const sizes: Record<string, number> = {
                    ArrowLeft: onLeft ? width - 24 : width + 24,
                    ArrowRight: onLeft ? width + 24 : width - 24,
                    Home: minimum,
                    End: maximum,
                }
                const next = sizes[event.key]
                if (next === undefined) return
                event.preventDefault()
                resize(next)
            }}
            onPointerDown={event => {
                if (event.button !== 0) return
                event.currentTarget.setPointerCapture(event.pointerId)
                event.currentTarget.focus()
                dragStart.current = { x: event.clientX, width }
            }}
            onPointerMove={event => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
                const start = dragStart.current
                if (!start) return
                const delta = event.clientX - start.x
                resize(side === 'left' ? start.width - delta : start.width + delta)
            }}
            onPointerUp={() => {
                dragStart.current = null
            }}>
            <div className="my-auto h-8 w-0.5 rounded-full bg-muted-foreground/40 group-hover:bg-primary" />
        </div>
    )
}

export function BrowserPanel({
    projectId,
    projectName,
    conversationId,
    canSignOut,
    backTitle,
    bot,
}: {
    /** Set when the panel shows the browser of a bot: one page, in a session of its own. */
    readonly bot?: { readonly session: string; readonly acting: boolean }
    readonly projectId: string
    readonly projectName: string
    readonly conversationId?: string
    readonly canSignOut: boolean
    readonly backTitle: string
}) {
    const workspace = useAssistantWorkspace()
    const queryClient = useQueryClient()
    const navigate = useNavigate()
    const panelId = useId()
    const session = bot?.session ?? 'default'
    const agentBrowserActive = bot?.acting ?? workspace.agentBrowserActive
    const scopeKey =
        bot === undefined ? (conversationId ?? `project:${projectId}`) : `${session}:${projectId}`
    // The stream socket binds its handlers once per mount, so action
    // handling reads the current scope through refs. Without them, a panel
    // mounted before a conversation was selected keeps refreshing (and
    // busy-filtering) the mount-time project scope forever.
    const scopeKeyRef = useRef(scopeKey)
    scopeKeyRef.current = scopeKey
    const conversationIdRef = useRef(conversationId)
    conversationIdRef.current = conversationId
    const tabsPath = conversationId
        ? `/api/assistant/conversations/${encodeURIComponent(conversationId)}/browser/tabs`
        : `/api/projects/${encodeURIComponent(projectId)}/browser/tabs`
    const tabsQuery = useQuery({
        queryKey: ['browser-tabs', scopeKey],
        queryFn: () => fetchJson<BrowserTabSet>(tabsPath),
        enabled: bot === undefined,
        retry: false,
    })
    const tabs = tabsQuery.data?.tabs ?? []
    const activeOrdinal = tabsQuery.data?.activeOrdinal ?? null
    const activeTab = tabs.find(tab => tab.ordinal === activeOrdinal) ?? null

    useEffect(() => {
        if (activeOrdinal === null) return
        setBackgroundTabOrdinals(previous => {
            if (!previous.has(activeOrdinal)) return previous
            const next = new Set(previous)
            next.delete(activeOrdinal)
            return next
        })
    }, [activeOrdinal])

    const [streamState, setStreamState] = useState<BrowserStreamState | null>(null)
    const [connected, setConnected] = useState(false)
    const [hasFrame, setHasFrame] = useState(false)
    // Tabs a background popup opened and nobody has visited yet carry a
    // subtle dot until activated (review).
    const [backgroundTabOrdinals, setBackgroundTabOrdinals] = useState<ReadonlySet<number>>(
        new Set()
    )
    const [frameSize, setFrameSize] = useState({ width: 0, height: 0 })
    const [ownedToken, setOwnedToken] = useState<string | null>(null)
    const [caption, setCaption] = useState<{ readonly text: string; readonly at: number } | null>(
        null
    )
    const [recentActionAt, setRecentActionAt] = useState(0)
    const [pointer, setPointer] = useState<PointerOverlay | null>(null)
    const [rectOverlay, setRectOverlay] = useState<RectOverlay | null>(null)
    const [addressDraft, setAddressDraft] = useState('')
    const [addressEditing, setAddressEditing] = useState(false)
    const [localLoading, setLocalLoading] = useState(false)
    const [signedOut, setSignedOut] = useState(false)
    const [closedIdle, setClosedIdle] = useState(false)
    const [viewersFull, setViewersFull] = useState(false)
    const [inlineError, setInlineError] = useState<string | null>(null)
    const [otherActingUntil, setOtherActingUntil] = useState(0)
    const [busyDismissed, setBusyDismissed] = useState(false)
    const [stillFrames, setStillFrames] = useState(false)
    const [queuePosition, setQueuePosition] = useState(0)
    const [queueTicket, setQueueTicket] = useState<string | null>(null)
    const [queueCancelled, setQueueCancelled] = useState(false)
    const [queueBusy, setQueueBusy] = useState(false)
    const [fallbackImage, setFallbackImage] = useState<string | null>(null)
    const [fallbackState, setFallbackState] = useState<FallbackFrame | null>(null)
    const [signOutOpen, setSignOutOpen] = useState(false)
    const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
    const [reducedMotion, setReducedMotion] = useState(
        () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
    const [pausedByYou, setPausedByYou] = useState(false)
    const [showKeyboardHint, setShowKeyboardHint] = useState(false)
    const [, setNowTick] = useState(0)

    const socketRef = useRef<WebSocket | null>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const viewportBoxRef = useRef<HTMLDivElement>(null)
    const pageWrapRef = useRef<HTMLDivElement>(null)
    const addressRef = useRef<HTMLInputElement>(null)
    const primaryButtonRef = useRef<HTMLButtonElement>(null)
    const ownedRef = useRef(false)
    const ownedTokenRef = useRef(ownedToken)
    ownedTokenRef.current = ownedToken
    const streamStateRef = useRef<BrowserStreamState | null>(null)
    const lastPaintedSeqRef = useRef(-1)
    const queuedFrameRef = useRef<{ seq: number; blob: Blob } | null>(null)
    const decodingFrameRef = useRef(false)
    const hasFrameRef = useRef(false)
    const mountedRef = useRef(true)
    const intentionalCloseRef = useRef(false)
    const reconnectAttemptRef = useRef(0)
    const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const takeWaitersRef = useRef<Array<(ok: boolean) => void>>([])
    const captionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const rectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const lastActionAtRef = useRef(0)
    const lastPointRef = useRef<{ x: number; y: number } | null>(null)
    const pointerKeyRef = useRef(0)
    const composingRef = useRef(false)
    const draggingRef = useRef(false)
    const pressFractionRef = useRef<{
        fx: number
        fy: number
        clientX: number
        clientY: number
    } | null>(null)
    const lastMoveSentRef = useRef(0)
    const lastTouchYRef = useRef(0)
    const materializedRef = useRef<string | null>(null)
    const patchedRef = useRef('')
    const tabsInvalidatedAtRef = useRef(0)
    const focusViewportOnTakeRef = useRef(false)
    const returnFocusRef = useRef(false)
    const patchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    // Popup bookkeeping (SPEC-022): the stream announces each site-opened
    // page once; these refs dedupe the tab record across re-announces and
    // reach the tab callbacks defined lower in the component.
    const recordedPopupsRef = useRef<Set<string>>(new Set())
    // While a popup tab record or activation is in flight, the debounced
    // state patch must not rewrite the currently active tab with the
    // popup address: the record lands first, then the patch re-evaluates
    // against the settled strip and finds nothing to do.
    const popupSyncRef = useRef(0)
    const tabsPathRef = useRef(tabsPath)
    tabsPathRef.current = tabsPath
    const tabsBodyRef = useRef<(url: string, title?: string) => Record<string, unknown>>(
        (url, title) => ({ url, title })
    )
    const activateTabRef = useRef<(tab: BrowserTab) => Promise<void>>(async () => {})

    const control =
        stillFrames && fallbackState?.control ? fallbackState.control : streamState?.control
    const controlState = control?.state
    const pauseReason = control?.pauseReason ?? null
    const owned =
        ownedToken !== null &&
        controlState === 'taken' &&
        // Still frames say whose control it is; the stream takes the token back itself.
        !(stillFrames && fallbackState?.control?.ownedByCaller === false)
    ownedRef.current = owned
    const agentActing =
        agentBrowserActive || (recentActionAt > 0 && Date.now() - recentActionAt < 4_000)
    const agentActingRef = useRef(agentActing)
    agentActingRef.current = agentActing

    // The acting window expires on a timer, not on the next render, so
    // the panel re-renders while an action is still marked recent.
    useEffect(() => {
        if (recentActionAt <= 0 || agentBrowserActive) return
        const interval = window.setInterval(() => setNowTick(tick => tick + 1), 1_000)
        return () => window.clearInterval(interval)
    }, [recentActionAt, agentBrowserActive])
    const otherConversationActing =
        !busyDismissed && otherActingUntil > Date.now() && conversationId !== undefined
    const phase = deriveBrowserPhase({
        connected: stillFrames ? fallbackState !== null : connected,
        hasState: stillFrames ? fallbackState !== null : streamState !== null,
        owned,
        controlState,
        pauseReason,
        busyInOtherConversation:
            !busyDismissed &&
            (otherConversationActing || control?.busyInOtherConversation === true),
        agentActing,
        closed: closedIdle,
        signedOut,
        labsOff:
            tabsQuery.isError &&
            tabsQuery.error instanceof PanelFetchError &&
            tabsQuery.error.status === 403,
        accessLost:
            tabsQuery.isError &&
            tabsQuery.error instanceof PanelFetchError &&
            tabsQuery.error.status === 404,
        stillFrames,
        viewersFull,
        queuePosition,
        queueCancelled,
        queueBusy,
    })
    const loading = streamState?.loading === true || localLoading
    const currentUrl = stillFrames ? (fallbackState?.url ?? '') : (streamState?.url ?? '')
    const security = stillFrames ? fallbackState?.security : streamState?.security

    useEffect(() => {
        const query = window.matchMedia('(prefers-reduced-motion: reduce)')
        const update = () => setReducedMotion(query.matches)
        query.addEventListener('change', update)
        return () => query.removeEventListener('change', update)
    }, [])

    useEffect(() => {
        if (addressEditing) return
        setAddressDraft(currentUrl === 'about:blank' ? '' : currentUrl)
    }, [currentUrl, addressEditing])

    useEffect(() => {
        streamStateRef.current = streamState
        if (streamState && streamState.loading === false) setLocalLoading(false)
        if (streamState?.url) setClosedIdle(false)
    }, [streamState])

    useEffect(() => {
        if (owned && focusViewportOnTakeRef.current) {
            focusViewportOnTakeRef.current = false
            pageWrapRef.current?.focus({ preventScroll: true })
        }
    }, [owned])

    useEffect(() => {
        if (!owned) setPausedByYou(false)
    }, [owned])

    // The keyboard hint is shown once, the first time this person takes
    // control, and then remembered per person. It stays available as the
    // frame's accessible description either way.
    useEffect(() => {
        if (!owned) return
        const key = `postdot:browser-hint-seen:${workspace.userId}`
        try {
            if (window.localStorage.getItem(key)) return
            window.localStorage.setItem(key, '1')
        } catch {
            return
        }
        setShowKeyboardHint(true)
        const timer = window.setTimeout(() => setShowKeyboardHint(false), 6_000)
        return () => window.clearTimeout(timer)
    }, [owned, workspace.userId])

    useEffect(() => {
        if (!owned && returnFocusRef.current) {
            returnFocusRef.current = false
            if (primaryButtonRef.current) {
                primaryButtonRef.current.focus({ preventScroll: true })
            } else {
                pageWrapRef.current?.focus({ preventScroll: true })
            }
        }
    }, [owned, controlState])

    const sendWs = useCallback((message: Record<string, unknown>) => {
        const socket = socketRef.current
        if (socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify(message))
            return true
        }
        return false
    }, [])

    const fallbackCommand = useCallback(
        async (action: string, input: Record<string, unknown> = {}): Promise<FallbackFrame> => {
            const response = await fetch('/api/assistant/browser', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                // The tab and its lease say who is in control; without them every command
                // but the picture itself is refused.
                body: JSON.stringify({
                    ...input,
                    projectId,
                    profile: session,
                    action,
                    clientId: getBrowserTabClientId(),
                    ...(ownedTokenRef.current !== null && action !== 'take' && action !== 'resume'
                        ? { leaseToken: ownedTokenRef.current }
                        : {}),
                }),
            })
            if (!response.ok) {
                const body = (await response.json().catch(() => ({}))) as {
                    error?: string
                    code?: string
                }
                throw new PanelFetchError(
                    body.error ?? m.assistant_browser_error(),
                    response.status,
                    body.code
                )
            }
            const frame = (await response.json()) as FallbackFrame
            // The command that follows a take leaves before the next render.
            if (frame.leaseToken) ownedTokenRef.current = frame.leaseToken
            return frame
        },
        [projectId, session]
    )

    const applyFallbackFrame = useCallback((frame: FallbackFrame) => {
        if (frame.image) {
            setFallbackImage(frame.image)
            setHasFrame(true)
            hasFrameRef.current = true
        }
        setFallbackState(frame)
    }, [])

    useEffect(() => {
        if (!stillFrames) return
        let cancelled = false
        const poll = async () => {
            try {
                const frame = await fallbackCommand('screenshot')
                if (cancelled) return
                applyFallbackFrame(frame)
                if (frame.leaseToken) setOwnedToken(frame.leaseToken)
            } catch {}
        }
        void poll()
        const interval = window.setInterval(() => void poll(), 1_000)
        return () => {
            cancelled = true
            window.clearInterval(interval)
        }
    }, [stillFrames, fallbackCommand, applyFallbackFrame])

    const handleAction = useCallback(
        (event: BrowserActionEvent) => {
            if (
                typeof event.conversationId === 'string' &&
                conversationIdRef.current !== undefined &&
                event.conversationId !== conversationIdRef.current
            ) {
                setBusyDismissed(false)
                setOtherActingUntil(Date.now() + 10_000)
                return
            }
            const state = streamStateRef.current
            const viewportWidth = state?.viewport?.width ?? frameSize.width
            const viewportHeight = state?.viewport?.height ?? frameSize.height
            const now = Date.now()
            if (event.point && viewportWidth > 0 && viewportHeight > 0) {
                const fx = Math.min(1, Math.max(0, event.point.x / viewportWidth))
                const fy = Math.min(1, Math.max(0, event.point.y / viewportHeight))
                const previous = lastPointRef.current
                const distancePx = previous
                    ? Math.hypot(
                          (fx - previous.x) * containerSize.width,
                          (fy - previous.y) * containerSize.height
                      )
                    : 0
                const travel = pointerTravelMs({
                    distancePx,
                    sinceLastMs: previous ? now - lastActionAtRef.current : 10_000,
                    reducedMotion,
                })
                lastPointRef.current = { x: fx, y: fy }
                pointerKeyRef.current++
                setPointer({
                    x: fx,
                    y: fy,
                    key: pointerKeyRef.current,
                    transitionMs: travel,
                    pulse: event.action === 'click' || event.action === 'submit',
                })
            }
            if (event.rect && viewportWidth > 0 && viewportHeight > 0) {
                if (rectTimerRef.current) clearTimeout(rectTimerRef.current)
                setRectOverlay({
                    x: event.rect.x / viewportWidth,
                    y: event.rect.y / viewportHeight,
                    width: event.rect.width / viewportWidth,
                    height: event.rect.height / viewportHeight,
                    key: now,
                })
                rectTimerRef.current = setTimeout(() => setRectOverlay(null), 1_500)
            }
            lastActionAtRef.current = now
            setRecentActionAt(now)
            setCaption({ text: captionForAction(event), at: now })
            if (captionTimerRef.current) clearTimeout(captionTimerRef.current)
            captionTimerRef.current = setTimeout(() => setCaption(null), 2_500)
            if (now - tabsInvalidatedAtRef.current > 2_000) {
                tabsInvalidatedAtRef.current = now
                void queryClient.invalidateQueries({
                    queryKey: ['browser-tabs', scopeKeyRef.current],
                })
            }
        },
        [
            containerSize.height,
            containerSize.width,
            frameSize.height,
            frameSize.width,
            queryClient,
            reducedMotion,
        ]
    )

    // Decode only the newest queued frame. Frames ack on receipt (see the
    // socket handler), so transport never waits for decode; while one
    // decode runs, newer arrivals replace the queued blob undecoded
    // instead of piling up bitmap work for frames nobody will see.
    const drainFrames = useCallback(async () => {
        if (decodingFrameRef.current) return
        decodingFrameRef.current = true
        try {
            while (mountedRef.current && queuedFrameRef.current) {
                const queued = queuedFrameRef.current
                queuedFrameRef.current = null
                if (queued.seq < lastPaintedSeqRef.current) continue
                try {
                    const bitmap = await createImageBitmap(queued.blob)
                    if (!mountedRef.current) {
                        bitmap.close()
                        return
                    }
                    if (queued.seq >= lastPaintedSeqRef.current) {
                        lastPaintedSeqRef.current = queued.seq
                        const canvas = canvasRef.current
                        if (canvas) {
                            canvas.width = bitmap.width
                            canvas.height = bitmap.height
                            canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
                        }
                        // Thirty frames a second: the panel renders again only for a new size.
                        const { width, height } = bitmap
                        setFrameSize(size =>
                            size.width === width && size.height === height
                                ? size
                                : { width, height }
                        )
                        setHasFrame(true)
                        hasFrameRef.current = true
                        setStillFrames(false)
                    }
                    bitmap.close()
                } catch {}
            }
        } finally {
            decodingFrameRef.current = false
        }
    }, [])

    // A popup page the site opened (window.open, target=_blank, OAuth)
    // becomes a tab in this strip and the active tab (SPEC-022). The
    // screencast has already switched in the sidecar; this records the tab
    // so it survives reopening. When the command path recorded the same
    // popup first, activate that record instead of duplicating it. A
    // recording failure stays visible, never silent.
    const recordPopup = useCallback(
        async (url: string, title?: string, background = false) => {
            // Compare and dedupe on the stored form: the store strips
            // fragments and credential parameters before persisting, so a
            // raw announced address would never match its tab (review).
            const sanitizedUrl = sanitizeBrowserTabUrl(url)
            const key = `${scopeKey}:${sanitizedUrl}`
            if (recordedPopupsRef.current.has(key)) return
            recordedPopupsRef.current.add(key)
            popupSyncRef.current++
            try {
                const cached = queryClient.getQueryData<BrowserTabSet>(['browser-tabs', scopeKey])
                const existing = cached?.tabs.find(tab => tab.url === sanitizedUrl)
                if (existing) {
                    if (background) {
                        if (cached?.activeOrdinal !== existing.ordinal) {
                            setBackgroundTabOrdinals(previous =>
                                previous.has(existing.ordinal)
                                    ? previous
                                    : new Set(previous).add(existing.ordinal)
                            )
                        }
                        return
                    }
                    if (cached?.activeOrdinal !== existing.ordinal) {
                        await activateTabRef.current(existing)
                    }
                    return
                }
                const created = await fetchJson<{ readonly tab?: BrowserTab }>(
                    tabsPathRef.current,
                    {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            ...tabsBodyRef.current(url, title),
                            // Popup source so the store write path dedupes
                            // and rate-limits announce-path popups too.
                            source: 'popup',
                            ...(background ? { activate: false } : {}),
                        }),
                    }
                )
                const createdOrdinal = created.tab?.ordinal
                if (background && createdOrdinal !== undefined) {
                    setBackgroundTabOrdinals(previous => new Set(previous).add(createdOrdinal))
                }
                await queryClient.invalidateQueries({ queryKey: ['browser-tabs', scopeKey] })
            } catch {
                recordedPopupsRef.current.delete(key)
                setInlineError(m.assistant_browser_error())
                void queryClient.invalidateQueries({ queryKey: ['browser-tabs', scopeKey] })
            } finally {
                popupSyncRef.current--
            }
        },
        [queryClient, scopeKey]
    )

    // A popup that closes itself returns the strip to its opener tab.
    const handlePopupClosed = useCallback(
        (url: string, openerUrl?: string) => {
            // Prune dedupe and indicator state for the closed popup so a
            // later popup to the same address records fresh (review).
            recordedPopupsRef.current.delete(`${scopeKey}:${sanitizeBrowserTabUrl(url)}`)
            const cached = queryClient.getQueryData<BrowserTabSet>(['browser-tabs', scopeKey])
            const closed = cached?.tabs.find(tab => tab.url === sanitizeBrowserTabUrl(url))
            if (closed) {
                setBackgroundTabOrdinals(previous => {
                    if (!previous.has(closed.ordinal)) return previous
                    const next = new Set(previous)
                    next.delete(closed.ordinal)
                    return next
                })
            }
            const opener = openerUrl
                ? cached?.tabs.find(tab => tab.url === sanitizeBrowserTabUrl(openerUrl))
                : undefined
            if (opener && closed && cached?.activeOrdinal === closed.ordinal) {
                popupSyncRef.current++
                void activateTabRef.current(opener).finally(() => {
                    popupSyncRef.current--
                })
                return
            }
            void queryClient.invalidateQueries({ queryKey: ['browser-tabs', scopeKey] })
        },
        [queryClient, scopeKey]
    )

    const connect = useCallback(() => {
        if (intentionalCloseRef.current) return
        setQueuePosition(0)
        setQueueTicket(null)
        setQueueCancelled(false)
        setQueueBusy(false)
        const existing = socketRef.current
        if (existing && existing.readyState <= WebSocket.OPEN) existing.close()
        // A fresh socket re-announces live popups; let dedupe rebuild from it.
        recordedPopupsRef.current.clear()
        const socket = new WebSocket(
            browserStreamUrl(projectId, window.location, getLocale(), session)
        )
        socketRef.current = socket
        socket.binaryType = 'arraybuffer'
        socket.onopen = () => {
            reconnectAttemptRef.current = 0
            setConnected(true)
            setViewersFull(false)
        }
        socket.onmessage = event => {
            void (async () => {
                if (typeof event.data === 'string') {
                    let message: Record<string, unknown>
                    try {
                        message = JSON.parse(event.data) as Record<string, unknown>
                    } catch {
                        return
                    }
                    if (message.type === 'queue') {
                        const queueState = typeof message.state === 'string' ? message.state : ''
                        if (queueState === 'queued') {
                            setQueuePosition(
                                typeof message.position === 'number' && message.position > 0
                                    ? message.position
                                    : 1
                            )
                            if (typeof message.ticket === 'string') {
                                setQueueTicket(message.ticket)
                            }
                        } else if (queueState === 'ready' || queueState === 'live') {
                            setQueuePosition(0)
                            setQueueTicket(null)
                        } else if (queueState === 'busy') {
                            setQueueBusy(true)
                            setQueuePosition(0)
                            setQueueTicket(null)
                            intentionalCloseRef.current = true
                        } else if (queueState === 'cancelled') {
                            setQueueCancelled(true)
                            setQueuePosition(0)
                            setQueueTicket(null)
                            intentionalCloseRef.current = true
                        }
                        return
                    }
                    if (message.type === 'state') {
                        setStreamState(message as BrowserStreamState)
                        return
                    }
                    if (message.type === 'control') {
                        if (typeof message.leaseToken === 'string') {
                            setOwnedToken(message.leaseToken)
                            const waiters = takeWaitersRef.current.splice(0)
                            for (const resolve of waiters) resolve(true)
                        }
                        if (message.control) {
                            setStreamState(current => ({
                                ...current,
                                control: message.control as BrowserStreamState['control'],
                            }))
                        }
                        return
                    }
                    if (message.type === 'action') {
                        handleAction(message as unknown as BrowserActionEvent)
                        return
                    }
                    if (message.type === 'popup') {
                        if (message.phase === 'closed') {
                            handlePopupClosed(
                                typeof message.url === 'string' ? message.url : '',
                                typeof message.openerUrl === 'string'
                                    ? message.openerUrl
                                    : undefined
                            )
                        } else if (typeof message.url === 'string') {
                            void recordPopup(
                                message.url,
                                typeof message.title === 'string' ? message.title : undefined,
                                message.background === true
                            )
                        }
                        return
                    }
                    if (message.type === 'notice') {
                        setInlineError(m.browser_popup_blocked())
                        return
                    }
                    if (message.type === 'closed') {
                        setClosedIdle(true)
                        return
                    }
                    if (message.type === 'error') {
                        const code = typeof message.code === 'string' ? message.code : undefined
                        if (code === 'VIEWERS_FULL') setViewersFull(true)
                        else if (code && code !== 'STREAM_DISCONNECTED') {
                            if (code === 'LEASE_HELD_BY_OTHER') {
                                const waiters = takeWaitersRef.current.splice(0)
                                for (const resolve of waiters) resolve(false)
                                setInlineError(m.browser_error_lease_held())
                            } else if (code === 'NAVIGATION_FAILED') {
                                setInlineError(m.browser_error_load())
                            } else if (code === 'STALE_CONTROL') {
                                setInlineError(m.browser_stale_control())
                            } else {
                                setInlineError(m.assistant_browser_error())
                            }
                        }
                    }
                    return
                }
                const buffer = event.data as ArrayBuffer
                if (buffer.byteLength < 4) return
                const seq = new DataView(buffer, 0, 4).getUint32(0, true)
                // Credit on receipt, before decode: paint order stays
                // seq-guarded below, and decode latency (plus the render
                // it triggers) must not throttle the next frame.
                sendWs({ type: 'ack', seq })
                if (seq >= lastPaintedSeqRef.current) {
                    queuedFrameRef.current = {
                        seq,
                        blob: new Blob([buffer.slice(4)], { type: 'image/jpeg' }),
                    }
                    void drainFrames()
                }
            })()
        }
        let retried = false
        const scheduleRetry = () => {
            // A replaced socket (remount, manual reconnect) must not tear
            // down its replacement when its own close event lands late.
            if (retried || socketRef.current !== socket) return
            retried = true
            setConnected(false)
            if (!mountedRef.current || intentionalCloseRef.current) return
            if (!hasFrameRef.current && reconnectAttemptRef.current >= 1) setStillFrames(true)
            const attempt = reconnectAttemptRef.current++
            const delay = Math.min(15_000, 1_000 * 2 ** Math.min(attempt, 4))
            if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
            reconnectTimerRef.current = setTimeout(connect, delay)
        }
        socket.onerror = scheduleRetry
        socket.onclose = scheduleRetry
        // eslint-disable-next-line react-hooks/exhaustive-deps -- connect identity is stable per mount
    }, [projectId, handleAction, recordPopup, handlePopupClosed, sendWs])

    useEffect(() => {
        mountedRef.current = true
        intentionalCloseRef.current = false
        connect()
        return () => {
            mountedRef.current = false
            intentionalCloseRef.current = true
            if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
            socketRef.current?.close()
            socketRef.current = null
            if (captionTimerRef.current) clearTimeout(captionTimerRef.current)
            if (rectTimerRef.current) clearTimeout(rectTimerRef.current)
            if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current)
            if (patchTimerRef.current) clearTimeout(patchTimerRef.current)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- one stream per panel mount
    }, [])

    useEffect(() => {
        const element = viewportBoxRef.current
        if (!element) return
        const observer = new ResizeObserver(entries => {
            const rect = entries[0]?.contentRect
            if (rect) setContainerSize({ width: rect.width, height: rect.height })
        })
        observer.observe(element)
        return () => observer.disconnect()
    }, [])

    useEffect(() => {
        if (!connected || stillFrames) return
        if (containerSize.width <= 0 || containerSize.height <= 0) return
        if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current)
        resizeTimerRef.current = setTimeout(() => {
            sendWs(
                resizeMessage(
                    containerSize.width,
                    containerSize.height,
                    window.devicePixelRatio || 1,
                    workspace.mobile
                )
            )
        }, 150)
        return () => {
            if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current)
        }
    }, [
        connected,
        stillFrames,
        containerSize.width,
        containerSize.height,
        sendWs,
        workspace.mobile,
    ])

    // The sidecar only slows the Assistant for a panel the person can
    // actually see, so visibility is reported over the stream socket.
    useEffect(() => {
        if (!connected || stillFrames) return
        const report = () =>
            sendWs({ type: 'visibility', visible: document.visibilityState === 'visible' })
        report()
        document.addEventListener('visibilitychange', report)
        return () => document.removeEventListener('visibilitychange', report)
    }, [connected, stillFrames, sendWs])

    useEffect(() => {
        if (!owned) return
        const interval = window.setInterval(() => {
            if (stillFrames) {
                void fallbackCommand('heartbeat').catch(() => {})
            } else {
                sendWs({ type: 'heartbeat' })
            }
        }, 20_000)
        return () => window.clearInterval(interval)
    }, [owned, stillFrames, fallbackCommand, sendWs])

    const takeControl = useCallback((): Promise<boolean> => {
        if (ownedRef.current) return Promise.resolve(true)
        setInlineError(null)
        const wasActing = agentActingRef.current
        if (stillFrames) {
            return fallbackCommand('take')
                .then(frame => {
                    if (frame.leaseToken) setOwnedToken(frame.leaseToken)
                    applyFallbackFrame(frame)
                    focusViewportOnTakeRef.current = true
                    if (wasActing) setPausedByYou(true)
                    return true
                })
                .catch(error => {
                    setInlineError(
                        error instanceof Error
                            ? m.assistant_browser_error()
                            : m.assistant_browser_error()
                    )
                    return false
                })
        }
        return new Promise<boolean>(resolve => {
            const timer = window.setTimeout(() => {
                takeWaitersRef.current = takeWaitersRef.current.filter(waiter => waiter !== onToken)
                setInlineError(m.browser_error_take_failed())
                resolve(false)
            }, 6_000)
            const onToken = (ok: boolean) => {
                window.clearTimeout(timer)
                if (ok) {
                    focusViewportOnTakeRef.current = true
                    if (wasActing) setPausedByYou(true)
                }
                resolve(ok)
            }
            takeWaitersRef.current.push(onToken)
            if (!sendWs({ type: 'take' })) {
                window.clearTimeout(timer)
                takeWaitersRef.current = takeWaitersRef.current.filter(waiter => waiter !== onToken)
                setInlineError(m.browser_error_take_failed())
                resolve(false)
            }
        })
    }, [applyFallbackFrame, fallbackCommand, sendWs, stillFrames])

    const returnControl = useCallback(() => {
        inputQueueRef.current?.clear()
        if (stillFrames) {
            void fallbackCommand('release')
                .then(frame => {
                    applyFallbackFrame(frame)
                    setOwnedToken(null)
                    returnFocusRef.current = true
                })
                .catch(() => {})
            return
        }
        sendWs({ type: 'release' })
        setOwnedToken(null)
        returnFocusRef.current = true
    }, [applyFallbackFrame, fallbackCommand, sendWs, stillFrames])

    const resumeAssistant = useCallback(() => {
        if (stillFrames) {
            void fallbackCommand('resume')
                .then(frame => applyFallbackFrame(frame))
                .catch(() => {})
            return
        }
        sendWs({ type: 'resume' })
        returnFocusRef.current = true
    }, [applyFallbackFrame, fallbackCommand, sendWs, stillFrames])

    const navigateTo = useCallback(
        async (url: string): Promise<boolean> => {
            setInlineError(null)
            if (!(await takeControl())) return false
            setLocalLoading(true)
            if (stillFrames) {
                try {
                    applyFallbackFrame(await fallbackCommand('open', { url }))
                    return true
                } catch {
                    setLocalLoading(false)
                    setInlineError(m.assistant_browser_error())
                    return false
                }
            }
            return sendWs({ type: 'navigate', url })
        },
        [applyFallbackFrame, fallbackCommand, sendWs, stillFrames, takeControl]
    )

    const inputQueueRef = useRef<ReturnType<
        typeof createBrowserInputQueue<{ action: string; input: Record<string, unknown> }>
    > | null>(null)
    if (inputQueueRef.current === null) {
        inputQueueRef.current = createBrowserInputQueue(async item => {
            await fallbackCommand(item.action, item.input)
        })
    }

    const goHistory = useCallback(
        async (direction: 'back' | 'forward') => {
            if (!(await takeControl())) return
            setLocalLoading(true)
            if (stillFrames) {
                try {
                    applyFallbackFrame(await fallbackCommand(direction))
                } catch {
                    setLocalLoading(false)
                }
                return
            }
            sendWs({ type: 'history', direction })
        },
        [applyFallbackFrame, fallbackCommand, sendWs, stillFrames, takeControl]
    )

    const reloadOrStop = useCallback(async () => {
        if (loading) {
            if (stillFrames) {
                void fallbackCommand('stop')
                    .then(frame => applyFallbackFrame(frame))
                    .catch(() => {})
            } else {
                sendWs({ type: 'stop' })
            }
            setLocalLoading(false)
            return
        }
        if (!(await takeControl())) return
        setLocalLoading(true)
        if (stillFrames) {
            try {
                applyFallbackFrame(await fallbackCommand('reload'))
            } catch {
                setLocalLoading(false)
            }
            return
        }
        sendWs({ type: 'reload' })
    }, [applyFallbackFrame, fallbackCommand, loading, sendWs, stillFrames, takeControl])

    const tabsBody = useCallback(
        (url: string, title?: string) =>
            conversationId ? { projectId, url, title } : { url, title },
        [conversationId, projectId]
    )
    tabsBodyRef.current = tabsBody

    const setTabsCache = useCallback(
        (set: BrowserTabSet) => {
            queryClient.setQueryData(['browser-tabs', scopeKey], set)
        },
        [queryClient, scopeKey]
    )

    const activateTab = useCallback(
        async (tab: BrowserTab) => {
            let materialized = false
            try {
                const set = await fetchJson<BrowserTabSet>(`${tabsPath}/${tab.ordinal}/activate`, {
                    method: 'POST',
                })
                setTabsCache(set)
                if (set.materializeError) {
                    setInlineError(m.assistant_browser_error())
                }
                // The sidecar already switched to (or navigated to) the tab
                // page. Navigating again would reload a popup mid-flow.
                materialized = set.materialization === 'navigated'
            } catch {}
            if (materialized) return
            const live = stillFrames ? fallbackState?.url : streamStateRef.current?.url
            if (tab.url !== 'about:blank' && !showsTabPage(live, tab.url)) {
                await navigateTo(tab.url)
            } else if (tab.url === 'about:blank' && live && live !== 'about:blank') {
                await navigateTo('about:blank')
            }
        },
        [applyFallbackFrame, fallbackState?.url, navigateTo, setTabsCache, stillFrames, tabsPath]
    )
    activateTabRef.current = activateTab

    const newTab = useCallback(async () => {
        try {
            await fetchJson<BrowserTab>(tabsPath, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(tabsBody('about:blank')),
            })
            await queryClient.invalidateQueries({ queryKey: ['browser-tabs', scopeKey] })
            await navigateTo('about:blank')
            addressRef.current?.focus()
            addressRef.current?.select()
        } catch {
            setInlineError(m.assistant_browser_error())
        }
    }, [navigateTo, queryClient, scopeKey, tabsBody, tabsPath])

    const closeTab = useCallback(
        async (tab: BrowserTab) => {
            const wasActive = tab.ordinal === activeOrdinal
            try {
                const set = await fetchJson<BrowserTabSet>(`${tabsPath}/${tab.ordinal}`, {
                    method: 'DELETE',
                })
                setTabsCache(set)
                if (wasActive) {
                    const next = set.tabs.find(entry => entry.ordinal === set.activeOrdinal)
                    const live = stillFrames ? fallbackState?.url : streamStateRef.current?.url
                    const target = next?.url ?? 'about:blank'
                    if (!showsTabPage(live, target)) await navigateTo(target)
                }
            } catch {
                setInlineError(m.assistant_browser_error())
            }
        },
        [activeOrdinal, fallbackState?.url, navigateTo, setTabsCache, stillFrames, tabsPath]
    )

    // A person opening the panel lands on the saved active tab page. An
    // auto-opened panel never navigates: the Assistant is already driving.
    useEffect(() => {
        if (workspace.browserOpenReason === 'auto') return
        if (materializedRef.current === scopeKey) return
        if (!activeTab || streamState === null) return
        materializedRef.current = scopeKey
        if (activeTab.url !== 'about:blank' && !showsTabPage(streamState.url, activeTab.url)) {
            void navigateTo(activeTab.url)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once per scope and mount
    }, [activeTab, scopeKey, streamState, workspace.browserOpenReason])

    // Person-opened empty panels start in the address field.
    useEffect(() => {
        if (workspace.browserOpenReason === 'auto') return
        if (tabsQuery.data && tabs.length === 0) addressRef.current?.focus()
        // eslint-disable-next-line react-hooks/exhaustive-deps -- opening moment only
    }, [tabsQuery.data])

    // Keep the active tab record with the live page (debounced like the
    // server-side recorder), so reopening restores where the person was.
    useEffect(() => {
        const url = stillFrames ? fallbackState?.url : streamState?.url
        if (!url || activeOrdinal === null) return
        if (popupSyncRef.current > 0) return
        const record = tabs.find(tab => tab.ordinal === activeOrdinal)
        // A browser that just started shows an empty page: the tab keeps its address.
        if (url === 'about:blank' && record && record.url !== 'about:blank') return
        const title = stillFrames ? undefined : streamState?.title
        if (record?.url === url && (!title || record.title === title)) return
        const key = `${scopeKey}:${activeOrdinal}:${url}:${title ?? ''}`
        if (patchedRef.current === key) return
        if (patchTimerRef.current) clearTimeout(patchTimerRef.current)
        patchTimerRef.current = setTimeout(() => {
            patchedRef.current = key
            void fetchJson<BrowserTab>(`${tabsPath}/${activeOrdinal}`, {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ url, title }),
            })
                .then(updated => {
                    queryClient.setQueryData<BrowserTabSet>(['browser-tabs', scopeKey], current =>
                        current
                            ? {
                                  ...current,
                                  tabs: current.tabs.map(tab =>
                                      tab.ordinal === updated.ordinal ? updated : tab
                                  ),
                              }
                            : current
                    )
                })
                .catch(() => {
                    patchedRef.current = ''
                    void queryClient.invalidateQueries({
                        queryKey: ['browser-tabs', scopeKey],
                    })
                })
        }, 900)
        return () => {
            if (patchTimerRef.current) clearTimeout(patchTimerRef.current)
        }
    }, [
        activeOrdinal,
        fallbackState?.url,
        queryClient,
        scopeKey,
        stillFrames,
        streamState?.title,
        streamState?.url,
        tabs,
        tabsPath,
    ])

    const currentViewport = useCallback(
        () =>
            effectiveViewportSize({
                stillFrames,
                // Still-frame mode has no stream state: the fallback frame
                // carries the emulated viewport size to map against.
                stillViewport: fallbackState?.viewport,
                streamViewport: streamStateRef.current?.viewport,
                frameSize,
            }),
        [
            fallbackState?.viewport?.height,
            fallbackState?.viewport?.width,
            frameSize.height,
            frameSize.width,
            stillFrames,
        ]
    )

    const pageFraction = useCallback(
        (clientX: number, clientY: number) => {
            const element = pageWrapRef.current
            if (!element) return null
            const rect = element.getBoundingClientRect()
            if (rect.width === 0 || rect.height === 0) return null
            const viewport = currentViewport()
            if (!viewport) return null
            return {
                fx: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
                fy: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
                viewport,
            }
        },
        [currentViewport]
    )

    const pagePoint = useCallback(
        (clientX: number, clientY: number) => {
            const fraction = pageFraction(clientX, clientY)
            return fraction
                ? mapFractionToViewport(fraction.fx, fraction.fy, fraction.viewport)
                : null
        },
        [pageFraction]
    )

    const sendPointerAt = useCallback(
        (
            eventKind: 'mousePressed' | 'mouseReleased' | 'mouseMoved',
            point: { x: number; y: number },
            extra: Record<string, unknown> = {}
        ) => {
            if (stillFrames) {
                if (eventKind === 'mousePressed') {
                    void inputQueueRef.current
                        ?.enqueue({
                            action: 'click',
                            input: {
                                x: point.x,
                                y: point.y,
                                expectedOrigin: streamStateRef.current?.origin,
                            },
                        })
                        .catch(() => {})
                }
                return
            }
            sendWs({ type: 'pointer', event: eventKind, ...point, ...extra })
        },
        [sendWs, stillFrames]
    )

    const sendPointer = useCallback(
        (
            eventKind: 'mousePressed' | 'mouseReleased' | 'mouseMoved',
            clientX: number,
            clientY: number,
            extra: Record<string, unknown> = {}
        ) => {
            const point = pagePoint(clientX, clientY)
            if (!point) return
            sendPointerAt(eventKind, point, extra)
        },
        [pagePoint, sendPointerAt]
    )

    const phaseRef = useRef(phase)
    phaseRef.current = phase
    const canImplicitTakeNow = useCallback(
        () => !implicitBlockedPhases.has(phaseRef.current) && !agentActingRef.current,
        []
    )
    const takeImplicitly = useCallback(
        async (replay: () => void) => {
            if (ownedRef.current) {
                replay()
                return
            }
            if (!canImplicitTakeNow()) return
            if (await takeControl()) replay()
        },
        [canImplicitTakeNow, takeControl]
    )

    useEffect(() => {
        const element = pageWrapRef.current
        if (!element) return
        const onWheel = (event: WheelEvent) => {
            if (!ownedRef.current) {
                if (!canImplicitTakeNow()) return
                event.preventDefault()
                const point = pagePoint(event.clientX, event.clientY)
                if (!point) return
                const { deltaX, deltaY } = event
                void takeImplicitly(() => {
                    if (stillFrames) {
                        void inputQueueRef.current
                            ?.enqueue({ action: 'scroll', input: { delta: deltaY } })
                            .catch(() => {})
                    } else {
                        sendWs({ type: 'wheel', ...point, deltaX, deltaY })
                    }
                })
                return
            }
            event.preventDefault()
            const point = pagePoint(event.clientX, event.clientY)
            if (!point) return
            if (stillFrames) {
                void inputQueueRef.current
                    ?.enqueue({ action: 'scroll', input: { delta: event.deltaY } })
                    .catch(() => {})
                return
            }
            sendWs({ type: 'wheel', ...point, deltaX: event.deltaX, deltaY: event.deltaY })
        }
        element.addEventListener('wheel', onWheel, { passive: false })
        return () => element.removeEventListener('wheel', onWheel)
    }, [canImplicitTakeNow, pagePoint, sendWs, stillFrames, hasFrame, takeImplicitly])

    const modifiersOf = (event: React.KeyboardEvent) =>
        (event.altKey ? 1 : 0) |
        (event.ctrlKey ? 2 : 0) |
        (event.metaKey ? 4 : 0) |
        (event.shiftKey ? 8 : 0)

    const onPageKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (composingRef.current) return
        if (event.key === 'Tab') return
        if (event.key === 'Escape') {
            if (!owned) return
            event.preventDefault()
            returnControl()
            return
        }
        const snapshot = {
            key: event.key,
            code: event.code,
            modifiers: modifiersOf(event),
            ctrlKey: event.ctrlKey,
            metaKey: event.metaKey,
            altKey: event.altKey,
        }
        const sendKeyDown = () => {
            if (stillFrames) {
                const printable =
                    snapshot.key.length === 1 &&
                    !snapshot.ctrlKey &&
                    !snapshot.metaKey &&
                    !snapshot.altKey
                void inputQueueRef.current
                    ?.enqueue(
                        printable
                            ? { action: 'type', input: { text: snapshot.key } }
                            : {
                                  action: 'press',
                                  input: {
                                      key: snapshot.key === ' ' ? 'Space' : snapshot.key,
                                  },
                              }
                    )
                    .catch(() => {})
                return
            }
            const printable =
                snapshot.key.length === 1 &&
                !snapshot.ctrlKey &&
                !snapshot.metaKey &&
                !snapshot.altKey
            sendWs({
                type: 'key',
                key: snapshot.key,
                code: snapshot.code,
                modifiers: snapshot.modifiers,
                phase: 'down',
                ...(printable ? { text: snapshot.key } : {}),
            })
        }
        if (!owned) {
            if (!canImplicitTakeNow()) return
            event.preventDefault()
            void takeImplicitly(sendKeyDown)
            return
        }
        event.preventDefault()
        sendKeyDown()
    }

    const onPageKeyUp = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (!owned || stillFrames) return
        if (event.key === 'Tab' || event.key === 'Escape') return
        sendWs({
            type: 'key',
            key: event.key,
            code: event.code,
            modifiers: modifiersOf(event),
            phase: 'up',
        })
    }

    const pressKey = (key: 'Backspace' | 'Enter') => {
        if (stillFrames) {
            void inputQueueRef.current?.enqueue({ action: 'press', input: { key } }).catch(() => {})
            return
        }
        for (const phase of ['down', 'up'] as const)
            sendWs({ type: 'key', key, code: key, modifiers: 0, phase })
    }

    const insertText = (text: string) => {
        if (stillFrames)
            void inputQueueRef.current?.enqueue({ action: 'type', input: { text } }).catch(() => {})
        else sendWs({ type: 'insert-text', text })
    }

    const typeFromKeyboard = ({ erase, write }: TypedChange) => {
        for (let step = 0; step < erase; step += 1) pressKey('Backspace')
        if (write !== '') insertText(write)
    }

    const openLastPage = useCallback(async () => {
        const url = stillFrames ? fallbackState?.url : streamStateRef.current?.url
        if (!url || url === 'about:blank') return
        if (activeOrdinal === null) {
            try {
                await fetchJson<BrowserTab>(tabsPath, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(
                        tabsBody(url, stillFrames ? undefined : streamStateRef.current?.title)
                    ),
                })
                await queryClient.invalidateQueries({ queryKey: ['browser-tabs', scopeKey] })
            } catch {}
        }
        await navigateTo(url)
    }, [
        activeOrdinal,
        fallbackState?.url,
        navigateTo,
        queryClient,
        scopeKey,
        stillFrames,
        tabsBody,
        tabsPath,
    ])

    const submitAddress = async (raw: string) => {
        const url = normalizeAddressInput(raw)
        if (!url) return
        setAddressEditing(false)
        if (activeOrdinal === null) {
            try {
                await fetchJson<BrowserTab>(tabsPath, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(tabsBody(url)),
                })
                await queryClient.invalidateQueries({
                    queryKey: ['browser-tabs', scopeKey],
                })
            } catch {}
        }
        await navigateTo(url)
        addressRef.current?.blur()
    }

    const reconnectNow = useCallback(() => {
        reconnectAttemptRef.current = 0
        setStillFrames(false)
        setClosedIdle(false)
        setViewersFull(false)
        setQueuePosition(0)
        setQueueTicket(null)
        setQueueCancelled(false)
        setQueueBusy(false)
        intentionalCloseRef.current = false
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
        connect()
    }, [connect])

    const signInAgain = useCallback(async () => {
        setSignedOut(false)
        reconnectNow()
        await navigateTo('about:blank')
    }, [navigateTo, reconnectNow])

    const cancelQueue = useCallback(async () => {
        const ticket = queueTicket
        setQueueCancelled(true)
        setQueuePosition(0)
        setQueueTicket(null)
        intentionalCloseRef.current = true
        socketRef.current?.close()
        if (ticket === null) return
        try {
            await fetchJson(
                `/api/projects/${encodeURIComponent(projectId)}/browser/sessions/queue/cancel`,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ ticket }),
                }
            )
        } catch {}
    }, [projectId, queueTicket])

    const signOut = useCallback(async () => {
        try {
            await fetchJson(
                `/api/projects/${encodeURIComponent(projectId)}/browser/sessions/${session}/clear`,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ confirm: true }),
                }
            )
            setSignOutOpen(false)
            setSignedOut(true)
            setOwnedToken(null)
        } catch {
            setInlineError(m.assistant_browser_error())
        }
    }, [projectId, session])

    const showEmpty =
        tabsQuery.isSuccess && tabs.length === 0 && phase !== 'access-lost' && phase !== 'labs-off'
    const displaySize = useMemo(() => {
        const fw = stillFrames ? (fallbackState?.viewport?.width ?? 1280) : frameSize.width
        const fh = stillFrames ? (fallbackState?.viewport?.height ?? 800) : frameSize.height
        if (fw <= 0 || fh <= 0) return { width: containerSize.width, height: containerSize.height }
        const cw = containerSize.width || fw
        const ch = containerSize.height || fh
        const scale = Math.min(cw / fw, ch / fh)
        return {
            width: Math.max(1, Math.round(fw * scale)),
            height: Math.max(1, Math.round(fh * scale)),
        }
    }, [
        containerSize.height,
        containerSize.width,
        fallbackState?.viewport?.height,
        fallbackState?.viewport?.width,
        frameSize.height,
        frameSize.width,
        stillFrames,
    ])

    const actingLabel =
        bot === undefined
            ? m.assistant_browser_state_assistant()
            : m.dot_browsing_label({ name: backTitle })
    const phaseText: Record<BrowserPhase, string> = {
        starting: m.browser_state_starting(),
        queued: m.browser_state_queued({ position: formatMessageNumber(queuePosition) }),
        'queue-cancelled': m.browser_state_queue_cancelled(),
        'live-agent': agentActing
            ? actingLabel
            : bot === undefined
              ? m.browser_state_ready()
              : backTitle,
        'live-acting': actingLabel,
        yours: m.assistant_browser_state_taken(),
        'paused-hold': m.browser_state_paused_hold(),
        'paused-expired': m.browser_state_expired(),
        'other-tab': m.assistant_browser_state_other_tab(),
        'busy-other-conversation': m.browser_busy_other(),
        'busy-server': m.browser_busy_server(),
        reconnecting: m.browser_reconnecting(),
        'closed-idle': m.browser_closed_idle(),
        'signed-out': m.browser_signed_out_person(),
        'labs-off': m.browser_labs_off(),
        'access-lost': m.browser_access_lost(),
        'still-frames': m.browser_still_frames(),
    }
    const phaseIcon =
        phase === 'yours' || phase === 'paused-hold' ? (
            <UserIcon aria-hidden="true" className="size-4 shrink-0" />
        ) : phase === 'other-tab' ? (
            <LockIcon aria-hidden="true" className="size-4 shrink-0" />
        ) : phase === 'paused-expired' ? (
            <PauseIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-[var(--state-attention)]"
            />
        ) : phase === 'access-lost' || phase === 'labs-off' || phase === 'signed-out' ? (
            <LockIcon aria-hidden="true" className="size-4 shrink-0" />
        ) : (
            <BotIcon aria-hidden="true" className="size-4 shrink-0" />
        )
    const secureIcon =
        !currentUrl || currentUrl === 'about:blank' ? (
            <MagnifierIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        ) : security === 'https' ? (
            <LockIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        ) : security === 'http' ? (
            <LockUnlockedIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-[var(--state-attention)]"
            />
        ) : (
            <GlobalIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        )
    const isPhone = workspace.mobile
    const isTabletAssistant = workspace.tablet && workspace.assistant
    const panelForConversation =
        workspace.assistant && !workspace.newConversation && !workspace.sharedSelection

    const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([])
    const onTabListKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (
            event.key !== 'ArrowRight' &&
            event.key !== 'ArrowLeft' &&
            event.key !== 'Home' &&
            event.key !== 'End'
        )
            return
        const index = tabs.findIndex(tab => tab.ordinal === activeOrdinal)
        if (index < 0) return
        event.preventDefault()
        const next =
            event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? tabs.length - 1
                  : event.key === 'ArrowRight'
                    ? (index + 1) % tabs.length
                    : (index - 1 + tabs.length) % tabs.length
        const tab = tabs[next]
        if (tab) {
            tabButtonRefs.current[next]?.focus()
            void activateTab(tab)
        }
    }

    return (
        <section
            id="assistant-browser-panel"
            aria-label={m.assistant_browser_title()}
            data-browser-panel="true"
            className="flex h-full w-full min-h-0 min-w-0 flex-col bg-surface-raised text-foreground">
            <div
                className={
                    isPhone
                        ? 'flex h-11 shrink-0 items-center gap-1 px-2'
                        : 'flex h-10 shrink-0 items-center gap-1 bg-surface-inset px-2'
                }>
                {isPhone ? (
                    <>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="min-w-0 shrink-0"
                            onClick={() => workspace.closeBrowser()}>
                            <AltArrowLeftIcon aria-hidden="true" className="size-4 shrink-0" />
                            <span className="truncate">
                                {m.browser_back_to({ title: backTitle })}
                            </span>
                        </Button>
                        {bot === undefined ? (
                            <DropdownMenu>
                                <DropdownMenuTrigger
                                    render={
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            className="min-w-0 flex-1 justify-start gap-2"
                                            aria-label={m.browser_tab_list_label()}></Button>
                                    }>
                                    {activeTab ? (
                                        <TabFavicon
                                            favicon={
                                                activeTab.url === currentUrl
                                                    ? streamState?.favicon
                                                    : undefined
                                            }
                                        />
                                    ) : (
                                        <GlobalIcon
                                            aria-hidden="true"
                                            className="size-4 shrink-0"
                                        />
                                    )}
                                    <span className="min-w-0 flex-1 truncate text-start">
                                        {activeTab
                                            ? tabTitle(
                                                  activeTab.url,
                                                  activeTab.title,
                                                  m.browser_new_tab()
                                              )
                                            : m.browser_new_tab()}
                                    </span>
                                    <AltArrowDownIcon
                                        aria-hidden="true"
                                        className="size-4 shrink-0"
                                    />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="start" className="min-w-56">
                                    {tabs.map(tab => (
                                        <DropdownMenuItem
                                            key={tab.ordinal}
                                            aria-current={
                                                tab.ordinal === activeOrdinal || undefined
                                            }
                                            onClick={() => void activateTab(tab)}>
                                            <TabFavicon
                                                favicon={
                                                    tab.url === currentUrl
                                                        ? streamState?.favicon
                                                        : undefined
                                                }
                                            />
                                            <span className="min-w-0 flex-1 truncate">
                                                {tabTitle(tab.url, tab.title, m.browser_new_tab())}
                                            </span>
                                            {tab.ordinal !== activeOrdinal &&
                                            backgroundTabOrdinals.has(tab.ordinal) ? (
                                                <span
                                                    aria-hidden="true"
                                                    className="size-1.5 shrink-0 rounded-full bg-foreground/60"
                                                />
                                            ) : null}
                                            {tab.ordinal === activeOrdinal ? (
                                                <span
                                                    aria-hidden="true"
                                                    className="size-1.5 rounded-full bg-foreground"
                                                />
                                            ) : null}
                                        </DropdownMenuItem>
                                    ))}
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onClick={() => void newTab()}>
                                        <AddIcon aria-hidden="true" />
                                        {m.browser_new_tab()}
                                    </DropdownMenuItem>
                                    {activeTab ? (
                                        <DropdownMenuItem onClick={() => void closeTab(activeTab)}>
                                            <CloseIcon aria-hidden="true" />
                                            {m.browser_close_tab({
                                                title: tabTitle(
                                                    activeTab.url,
                                                    activeTab.title,
                                                    m.browser_new_tab()
                                                ),
                                            })}
                                        </DropdownMenuItem>
                                    ) : null}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        ) : null}
                    </>
                ) : bot !== undefined ? (
                    <p className="min-w-0 flex-1 truncate px-1 text-sm font-medium">
                        <bdi>{streamState?.title || backTitle}</bdi>
                    </p>
                ) : (
                    <>
                        <div
                            role="group"
                            aria-label={m.browser_tab_list_label()}
                            className="flex min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto"
                            onKeyDown={onTabListKey}>
                            {tabsQuery.isSuccess && tabs.length === 0 ? (
                                <div
                                    role="none"
                                    className="group flex h-8 shrink-0 items-center rounded-t-md bg-surface-raised text-sm font-medium text-foreground">
                                    <button
                                        type="button"
                                        aria-current="true"
                                        aria-label={m.browser_new_tab()}
                                        className="flex h-full items-center gap-1.5 rounded-t-md pe-2 ps-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        onClick={() => addressRef.current?.focus()}>
                                        <GlobalIcon
                                            aria-hidden="true"
                                            className="size-3.5 shrink-0 text-muted-foreground"
                                        />
                                        <span>{m.browser_new_tab()}</span>
                                    </button>
                                </div>
                            ) : null}
                            {tabs.map((tab, index) => {
                                const selected = tab.ordinal === activeOrdinal
                                const title = tabTitle(
                                    tab.ordinal === activeOrdinal && currentUrl
                                        ? currentUrl
                                        : tab.url,
                                    tab.ordinal === activeOrdinal && streamState?.title
                                        ? streamState.title
                                        : tab.title,
                                    m.browser_new_tab()
                                )
                                return (
                                    <div
                                        key={tab.ordinal}
                                        role="none"
                                        className={cn(
                                            'group flex h-8 max-w-44 shrink-0 items-center rounded-t-md text-sm',
                                            selected
                                                ? 'bg-surface-raised font-medium text-foreground'
                                                : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'
                                        )}>
                                        <button
                                            type="button"
                                            aria-current={selected || undefined}
                                            aria-label={title}
                                            ref={element => {
                                                tabButtonRefs.current[index] = element
                                            }}
                                            className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-t-md pe-1 ps-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                            onClick={() => void activateTab(tab)}>
                                            <TabFavicon
                                                favicon={
                                                    tab.url === currentUrl
                                                        ? streamState?.favicon
                                                        : undefined
                                                }
                                            />
                                            <span className="min-w-0 flex-1 truncate text-start">
                                                {title}
                                            </span>
                                            {backgroundTabOrdinals.has(tab.ordinal) &&
                                            tab.ordinal !== activeOrdinal ? (
                                                <span
                                                    aria-hidden="true"
                                                    className="size-1.5 shrink-0 rounded-full bg-foreground/60"
                                                />
                                            ) : null}
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={m.browser_close_tab({ title })}
                                            className={cn(
                                                'me-1 flex size-5 shrink-0 items-center justify-center rounded-sm outline-none hover:bg-surface-hover focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring',
                                                selected
                                                    ? 'opacity-70 hover:opacity-100'
                                                    : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                                            )}
                                            onClick={() => void closeTab(tab)}>
                                            <CloseIcon aria-hidden="true" className="size-3.5" />
                                        </button>
                                    </div>
                                )
                            })}
                        </div>
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            label={m.browser_new_tab()}
                            className="size-7 shrink-0"
                            onClick={() => void newTab()}>
                            <AddIcon aria-hidden="true" className="size-4" />
                        </IconButton>
                    </>
                )}
                {isTabletAssistant && panelForConversation ? (
                    <div
                        role="group"
                        aria-label={m.browser_tabs_label()}
                        className="ms-1 flex shrink-0 rounded-lg bg-surface-raised/70 p-0.5">
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-pressed={workspace.browserSurface === 'conversation'}
                            className="h-7 rounded-md px-2.5 aria-pressed:bg-surface-raised aria-pressed:shadow-sm"
                            onClick={() => workspace.setBrowserSurface('conversation')}>
                            {m.browser_surface_conversation()}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-pressed={workspace.browserSurface === 'browser'}
                            className="h-7 rounded-md px-2.5 aria-pressed:bg-surface-raised aria-pressed:shadow-sm"
                            onClick={() => workspace.setBrowserSurface('browser')}>
                            {m.browser_surface_browser()}
                        </Button>
                    </div>
                ) : null}
                <div className="ms-auto flex shrink-0 items-center gap-0.5">
                    {!isPhone && !workspace.tablet && !workspace.browserPreferences.maximized ? (
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            label={
                                workspace.browserPreferences.side === 'left'
                                    ? m.browser_move_right()
                                    : m.browser_move_left()
                            }
                            onClick={() =>
                                workspace.updateBrowserPreferences({
                                    ...workspace.browserPreferences,
                                    side:
                                        workspace.browserPreferences.side === 'left'
                                            ? 'right'
                                            : 'left',
                                })
                            }>
                            <SidebarIcon aria-hidden="true" className="size-4" />
                        </IconButton>
                    ) : null}
                    {!isPhone ? (
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            label={
                                workspace.browserPreferences.maximized
                                    ? m.browser_restore()
                                    : m.browser_maximize()
                            }
                            aria-pressed={workspace.browserPreferences.maximized}
                            onClick={() =>
                                workspace.updateBrowserPreferences({
                                    ...workspace.browserPreferences,
                                    maximized: !workspace.browserPreferences.maximized,
                                })
                            }>
                            {workspace.browserPreferences.maximized ? (
                                <MinimizeIcon aria-hidden="true" className="size-4" />
                            ) : (
                                <MaximizeIcon aria-hidden="true" className="size-4" />
                            )}
                        </IconButton>
                    ) : null}
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={
                                <IconButton
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    label={m.browser_options()}
                                />
                            }>
                            <MenuDotsIcon aria-hidden="true" className="size-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-56">
                            <DropdownMenuCheckboxItem
                                checked={workspace.browserPreferences.autoOpen}
                                onCheckedChange={checked =>
                                    workspace.updateBrowserPreferences({
                                        ...workspace.browserPreferences,
                                        autoOpen: checked === true,
                                    })
                                }>
                                {m.browser_auto_open()}
                            </DropdownMenuCheckboxItem>
                            {canSignOut ? (
                                <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                        className="text-destructive-foreground focus:text-destructive-foreground"
                                        onClick={() => setSignOutOpen(true)}>
                                        {m.browser_sign_out_action()}
                                    </DropdownMenuItem>
                                </>
                            ) : null}
                        </DropdownMenuContent>
                    </DropdownMenu>
                    {!isPhone ? (
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            label={m.browser_close_panel()}
                            onClick={() => workspace.closeBrowser()}>
                            <CloseIcon aria-hidden="true" className="size-4" />
                        </IconButton>
                    ) : null}
                </div>
            </div>

            <form
                className="flex shrink-0 items-center gap-0.5 px-2 py-1.5"
                onSubmit={event => {
                    event.preventDefault()
                    void submitAddress(addressDraft)
                }}>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.browser_back()}
                    disabled={!streamState?.canBack && !stillFrames}
                    onClick={() => void goHistory('back')}>
                    <ArrowLeftIcon aria-hidden="true" className="size-4" />
                </IconButton>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.browser_forward()}
                    disabled={!streamState?.canForward && !stillFrames}
                    onClick={() => void goHistory('forward')}>
                    <ArrowRightIcon aria-hidden="true" className="size-4" />
                </IconButton>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={loading ? m.browser_stop() : m.browser_reload()}
                    disabled={!loading && (!currentUrl || currentUrl === 'about:blank')}
                    onClick={() => void reloadOrStop()}>
                    {loading ? (
                        <CloseIcon aria-hidden="true" className="size-4" />
                    ) : (
                        <RefreshIcon
                            aria-hidden="true"
                            className={cn('size-4', phase === 'starting' && 'animate-spin')}
                        />
                    )}
                </IconButton>
                <div className="relative min-w-0 flex-1">
                    <span className="pointer-events-none absolute top-1/2 start-2.5 -translate-y-1/2">
                        {secureIcon}
                    </span>
                    <Input
                        ref={addressRef}
                        type="text"
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-label={m.browser_address()}
                        placeholder={m.browser_address_placeholder()}
                        className="h-8 ps-8 text-sm"
                        value={addressDraft}
                        disabled={phase === 'access-lost' || phase === 'labs-off'}
                        onFocus={event => {
                            setAddressEditing(true)
                            event.currentTarget.select()
                        }}
                        onBlur={() => setAddressEditing(false)}
                        onChange={event => setAddressDraft(event.target.value)}
                    />
                </div>
                {loading ? (
                    <span role="status" className="sr-only">
                        {m.browser_loading_page()}
                    </span>
                ) : null}
            </form>

            <div
                ref={viewportBoxRef}
                aria-busy={loading || phase === 'starting'}
                className="relative min-h-0 flex-1 overflow-hidden bg-surface-raised">
                {showEmpty ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                        <p className="text-sm text-foreground">{m.browser_empty_host_line()}</p>
                        <p className="text-sm text-muted-foreground">
                            {m.browser_empty_signed_in({ project: projectName })}
                        </p>
                        {currentUrl && currentUrl !== 'about:blank' ? (
                            <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="mt-2"
                                onClick={() => void openLastPage()}>
                                {m.browser_open_last_page()}
                            </Button>
                        ) : null}
                    </div>
                ) : phase === 'access-lost' || phase === 'labs-off' || phase === 'signed-out' ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                        <LockIcon aria-hidden="true" className="size-8 text-muted-foreground" />
                        <p
                            role={phase === 'access-lost' ? 'alert' : 'status'}
                            className="text-sm text-foreground">
                            {phaseText[phase]}
                        </p>
                    </div>
                ) : (
                    <div className="flex h-full w-full items-center justify-center overflow-hidden">
                        <div
                            ref={pageWrapRef}
                            data-browser-page="true"
                            tabIndex={0}
                            role="group"
                            aria-label={m.assistant_browser_page()}
                            aria-describedby={`${panelId}-hint`}
                            className="relative shrink-0 touch-none bg-white outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset dark:bg-surface-raised"
                            style={{
                                width: displaySize.width || undefined,
                                height: displaySize.height || undefined,
                            }}
                            onPointerDown={event => {
                                // Capture the page point now, from the box
                                // as it is at press time: focusing the wrap
                                // (and the async take replay) can shift the
                                // box a few pixels, and mapping the stale
                                // client point against the shifted box
                                // would land the click off target.
                                const captured = pagePoint(event.clientX, event.clientY)
                                const capturedFraction = pageFraction(event.clientX, event.clientY)
                                const press = () => {
                                    pageWrapRef.current?.focus({ preventScroll: true })
                                    draggingRef.current = true
                                    pressFractionRef.current = capturedFraction
                                        ? {
                                              fx: capturedFraction.fx,
                                              fy: capturedFraction.fy,
                                              clientX: event.clientX,
                                              clientY: event.clientY,
                                          }
                                        : null
                                    lastTouchYRef.current = event.clientY
                                    const pressExtra = {
                                        button:
                                            event.button === 2
                                                ? 'right'
                                                : event.button === 1
                                                  ? 'middle'
                                                  : 'left',
                                        clickCount: event.detail || 1,
                                    }
                                    if (captured) {
                                        sendPointerAt('mousePressed', captured, pressExtra)
                                    } else {
                                        sendPointer(
                                            'mousePressed',
                                            event.clientX,
                                            event.clientY,
                                            pressExtra
                                        )
                                    }
                                }
                                if (!owned) {
                                    void takeImplicitly(press)
                                    return
                                }
                                press()
                            }}
                            onPointerMove={event => {
                                if (!owned) return
                                const now = Date.now()
                                if (now - lastMoveSentRef.current < 16) return
                                if (event.pointerType === 'touch') {
                                    // A one-finger drag scrolls the page; a
                                    // tap already went down and up as a click.
                                    if (!draggingRef.current || stillFrames) return
                                    const dy = lastTouchYRef.current - event.clientY
                                    lastTouchYRef.current = event.clientY
                                    if (!dy) return
                                    lastMoveSentRef.current = now
                                    const point = pagePoint(event.clientX, event.clientY)
                                    const rect = pageWrapRef.current?.getBoundingClientRect()
                                    const viewportHeight = streamStateRef.current?.viewport?.height
                                    const scaleY =
                                        rect && viewportHeight ? viewportHeight / rect.height : 1
                                    if (point)
                                        sendWs({
                                            type: 'wheel',
                                            ...point,
                                            deltaX: 0,
                                            deltaY: Math.round(dy * scaleY),
                                        })
                                    return
                                }
                                lastMoveSentRef.current = now
                                sendPointer('mouseMoved', event.clientX, event.clientY, {
                                    buttons: draggingRef.current ? 1 : 0,
                                })
                            }}
                            onPointerUp={event => {
                                if (!owned) return
                                draggingRef.current = false
                                const extra = {
                                    button:
                                        event.button === 2
                                            ? 'right'
                                            : event.button === 1
                                              ? 'middle'
                                              : 'left',
                                    clickCount: event.detail || 1,
                                }
                                // A release at the press position (a
                                // click, not a drag) rescales the press
                                // fraction into the current viewport: if
                                // the viewport changed since the press,
                                // mapping the release client point fresh
                                // could land it on another element.
                                const fraction = pressFractionRef.current
                                pressFractionRef.current = null
                                const moved =
                                    fraction &&
                                    (Math.abs(event.clientX - fraction.clientX) > 1 ||
                                        Math.abs(event.clientY - fraction.clientY) > 1)
                                const viewport = fraction && !moved ? currentViewport() : null
                                if (fraction && viewport) {
                                    sendPointerAt(
                                        'mouseReleased',
                                        mapFractionToViewport(fraction.fx, fraction.fy, viewport),
                                        extra
                                    )
                                    return
                                }
                                sendPointer('mouseReleased', event.clientX, event.clientY, extra)
                            }}
                            onPointerCancel={() => {
                                draggingRef.current = false
                                pressFractionRef.current = null
                            }}
                            onContextMenu={event => {
                                if (owned) event.preventDefault()
                            }}
                            onKeyDown={onPageKeyDown}
                            onKeyUp={onPageKeyUp}
                            onPaste={event => {
                                if (!owned && !canImplicitTakeNow()) return
                                event.preventDefault()
                                const text = event.clipboardData.getData('text')
                                if (!text) return
                                const insert = () => insertText(text)
                                if (!owned) {
                                    void takeImplicitly(insert)
                                    return
                                }
                                insert()
                            }}
                            onCompositionStart={() => {
                                composingRef.current = true
                            }}
                            onCompositionEnd={event => {
                                composingRef.current = false
                                if (!owned || stillFrames) return
                                const text = event.data
                                if (text) sendWs({ type: 'insert-text', text })
                            }}>
                            {stillFrames && fallbackImage ? (
                                <img
                                    alt=""
                                    draggable={false}
                                    className="absolute inset-0 h-full w-full"
                                    src={`data:image/jpeg;base64,${fallbackImage}`}
                                />
                            ) : (
                                <canvas
                                    ref={canvasRef}
                                    aria-hidden="true"
                                    className="absolute inset-0 h-full w-full"
                                />
                            )}
                            {rectOverlay ? (
                                <div
                                    key={rectOverlay.key}
                                    aria-hidden="true"
                                    className="pointer-events-none absolute rounded-[4px] border border-neutral-500/50 bg-neutral-500/10 dark:border-neutral-300/50 dark:bg-neutral-300/10"
                                    style={{
                                        left: `calc(${rectOverlay.x * 100}% - 6px)`,
                                        top: `calc(${rectOverlay.y * 100}% - 6px)`,
                                        width: `calc(${rectOverlay.width * 100}% + 12px)`,
                                        height: `calc(${rectOverlay.height * 100}% + 12px)`,
                                        opacity: reducedMotion ? 1 : 0.35,
                                        transition: reducedMotion
                                            ? 'none'
                                            : 'opacity 1500ms linear',
                                        animation: reducedMotion
                                            ? 'none'
                                            : 'browser-rect-fade 1500ms linear forwards',
                                    }}
                                />
                            ) : null}
                            {pointer ? (
                                <div
                                    key={pointer.key}
                                    aria-hidden="true"
                                    className="pointer-events-none absolute z-10"
                                    style={{
                                        left: `${pointer.x * 100}%`,
                                        top: `${pointer.y * 100}%`,
                                        transition:
                                            pointer.transitionMs > 0
                                                ? `left ${pointer.transitionMs}ms ease-out, top ${pointer.transitionMs}ms ease-out`
                                                : 'none',
                                    }}>
                                    <span className="absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-neutral-700/70 dark:border-neutral-200/70" />
                                    <svg
                                        aria-hidden="true"
                                        viewBox="0 0 12 20"
                                        className="absolute top-0 start-0 size-5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.4)]">
                                        <path
                                            d="M1 1 L1 15.5 L4.6 12.3 L7 18.6 L9.2 17.6 L6.8 11.4 L10.8 11.4 Z"
                                            className="fill-neutral-900 stroke-white dark:fill-neutral-100 dark:stroke-neutral-900"
                                            strokeWidth="1.4"
                                            strokeLinejoin="round"
                                        />
                                    </svg>
                                    {pointer.pulse && !reducedMotion ? (
                                        <span
                                            ref={element => {
                                                element?.animate(
                                                    [
                                                        {
                                                            transform:
                                                                'translate(-50%,-50%) scale(1)',
                                                            opacity: 0.7,
                                                        },
                                                        {
                                                            transform:
                                                                'translate(-50%,-50%) scale(1.4)',
                                                            opacity: 0,
                                                        },
                                                    ],
                                                    { duration: 240, easing: 'ease-out' }
                                                )
                                            }}
                                            className="absolute size-5 rounded-full border-2 border-foreground"
                                        />
                                    ) : null}
                                    {pointer.pulse && !reducedMotion ? (
                                        <span
                                            ref={element => {
                                                element?.animate(
                                                    [
                                                        {
                                                            transform:
                                                                'translate(-50%,-50%) scale(1)',
                                                            opacity: 0.5,
                                                        },
                                                        {
                                                            transform:
                                                                'translate(-50%,-50%) scale(2.2)',
                                                            opacity: 0,
                                                        },
                                                    ],
                                                    { duration: 900, easing: 'ease-out' }
                                                )
                                            }}
                                            className="absolute size-5 rounded-full border border-foreground"
                                        />
                                    ) : null}
                                </div>
                            ) : null}
                        </div>
                    </div>
                )}
                <style>{`@keyframes browser-rect-fade { from { opacity: 1; } to { opacity: 0; } }`}</style>
            </div>

            {inlineError ? (
                <p role="alert" className="shrink-0 px-4 pt-2 text-sm text-destructive-foreground">
                    {inlineError}
                </p>
            ) : null}
            <span id={`${panelId}-hint`} className="sr-only">
                {m.browser_keyboard_hint()}
            </span>
            {showKeyboardHint && owned ? (
                <p role="status" className="shrink-0 px-4 pt-2 text-xs text-muted-foreground">
                    {m.browser_keyboard_hint()}
                </p>
            ) : null}

            <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="text-muted-foreground">{phaseIcon}</span>
                    <p className="shrink-0 text-sm font-medium" role="status">
                        {phaseText[phase]}
                    </p>
                    {pausedByYou ? (
                        <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                            {m.browser_state_paused_you()}
                        </p>
                    ) : null}
                </div>
                {caption ? (
                    isPhone ? (
                        <span className="sr-only" aria-live="polite">
                            {caption.text}
                        </span>
                    ) : (
                        <p
                            aria-live="polite"
                            className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                            {caption.text}
                        </p>
                    )
                ) : null}
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {phase === 'starting' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => workspace.closeBrowser()}>
                            {m.common_cancel()}
                        </Button>
                    ) : phase === 'queued' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => void cancelQueue()}>
                            {m.common_cancel()}
                        </Button>
                    ) : phase === 'queue-cancelled' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={reconnectNow}>
                            {m.browser_start()}
                        </Button>
                    ) : phase === 'yours' || phase === 'paused-hold' ? (
                        <>
                            <BrowserPageKeyboard
                                onType={typeFromKeyboard}
                                onEnter={() => pressKey('Enter')}
                            />
                            <Button
                                ref={primaryButtonRef}
                                type="button"
                                size="sm"
                                onClick={returnControl}>
                                <HandIcon aria-hidden="true" className="size-4" />
                                {m.assistant_browser_return()}
                            </Button>
                        </>
                    ) : phase === 'paused-expired' ? (
                        <>
                            <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => void takeControl()}>
                                {m.assistant_browser_take()}
                            </Button>
                            <Button
                                ref={primaryButtonRef}
                                type="button"
                                size="sm"
                                onClick={resumeAssistant}>
                                {m.assistant_browser_resume()}
                            </Button>
                        </>
                    ) : phase === 'other-tab' ? null : phase === 'busy-other-conversation' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={() => setBusyDismissed(true)}>
                            {m.browser_watch_instead()}
                        </Button>
                    ) : phase === 'reconnecting' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={reconnectNow}>
                            {m.browser_reconnect_now()}
                        </Button>
                    ) : phase === 'closed-idle' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={reconnectNow}>
                            {m.browser_start()}
                        </Button>
                    ) : phase === 'signed-out' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={() => void signInAgain()}>
                            {m.browser_sign_in()}
                        </Button>
                    ) : phase === 'labs-off' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={() => void navigate({ to: '/dashboard/settings/assistant' })}>
                            {m.browser_open_settings()}
                        </Button>
                    ) : phase === 'access-lost' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={() => workspace.closeBrowser()}>
                            {m.common_close()}
                        </Button>
                    ) : phase === 'busy-server' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={reconnectNow}>
                            {m.common_retry()}
                        </Button>
                    ) : phase === 'still-frames' ? (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setInlineError(m.browser_still_frames())}>
                            {m.browser_details()}
                        </Button>
                    ) : phase === 'live-agent' ? null : (
                        <Button
                            ref={primaryButtonRef}
                            type="button"
                            size="sm"
                            onClick={() => void takeControl()}>
                            <CursorIcon aria-hidden="true" className="size-4" />
                            {m.assistant_browser_take()}
                        </Button>
                    )}
                </div>
            </div>

            <Dialog open={signOutOpen} onOpenChange={setSignOutOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.browser_sign_out_confirm_title()}</DialogTitle>
                        <DialogDescription>{m.browser_sign_out_confirm_body()}</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={() => setSignOutOpen(false)}>
                            {m.common_cancel()}
                        </Button>
                        <Button type="button" onClick={() => void signOut()}>
                            {m.browser_sign_out_confirm_action()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </section>
    )
}

function TabFavicon({ favicon }: { readonly favicon?: string }) {
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        setFailed(false)
    }, [favicon])
    // Only the data URL the sidecar fetched inside the page is shown; the
    // person's browser never requests the site for a tab icon.
    if (!favicon?.startsWith('data:') || failed) {
        return <GlobalIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
    }
    return (
        <img
            alt=""
            aria-hidden="true"
            src={favicon}
            className="size-3.5 shrink-0"
            loading="lazy"
            onError={() => setFailed(true)}
        />
    )
}
