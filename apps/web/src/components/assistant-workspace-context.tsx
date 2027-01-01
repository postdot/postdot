import {
    applyStreamFrame,
    emptyState,
    isAssistantWorking,
    type Frame,
} from '@postdot/core/assistant-conversation'
import type {
    AssistantModel,
    AssistantPickerConnection,
    AssistantReasoningLevel,
} from '@postdot/core/assistant-models'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useRouter } from '@tanstack/react-router'
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode,
} from 'react'

import { api } from '@/lib/api'
import {
    assistantRequest,
    type AssistantHistoryRow,
    type AssistantSearchResult,
} from '@/lib/assistant-history'
import {
    readPanePreferences,
    savePanePreferences,
    type PanePreferences,
} from '@/lib/assistant-layout'
import { assistantFilledBeforeReload, rememberAssistantFills } from '@/lib/assistant-reload'
import {
    readBrowserPanelPreferences,
    saveBrowserPanelPreferences,
    type BrowserPanelPreferences,
} from '@/lib/browser-panel'
import { useIsLabsFeatureEnabled } from '@/lib/dashboard-context'
import {
    conversationDotId,
    dotIdOfPath,
    dotPath,
    DotsClient,
    dotsKey,
    isDotsPath,
} from '@/lib/dots'
import {
    isInExtensionPanel,
    readPanelSubject,
    savePanelSubject,
    startsPanelConversation,
    usePanelTab,
    type PanelSubject,
} from '@/lib/extension-panel'
import type { ProjectRealtimeEventSourceLike } from '@/lib/project-realtime'
import {
    listSharedConversations,
    searchSharedConversations,
    scopeProjects,
    sharedAssistantFeature,
    sharedAssistantKey,
    type SharedScope,
} from '@/lib/shared-assistant'
import { openEventSource } from '@/lib/shared-event-source'
import { playSoundCue, sendBrowserNotification } from '@/lib/sound-cues'
import * as m from '@/paraglide/messages.js'

type AssistantStatusReason =
    | 'not_configured'
    | 'handover'
    | 'leader_unreachable'
    | 'runtime_unavailable'
type AssistantAvailability =
    | AssistantStatusReason
    | 'loading'
    | 'unreachable'
    | 'no-model'
    | 'ready'

const workspaceRetryMs = [2_000, 5_000, 15_000, 30_000, 60_000] as const
const workspaceWatchdogMs = 45_000

function useWorkspace(userId: string) {
    const router = useRouter()
    const client = useQueryClient()
    const historyKey = ['assistant-history', userId] as const
    const statusKey = ['assistant-status', userId] as const
    const [mode, setMode] = useState<'studio' | 'assistant'>(
        // In the extension, the Assistant is what the person came for.
        isInExtensionPanel() || assistantFilledBeforeReload(userId) ? 'assistant' : 'studio'
    )
    useEffect(() => rememberAssistantFills(userId, mode === 'assistant'), [userId, mode])
    // A dot has its pages, on the Assistant's side of Studio, and a page it opens sits beside its
    // conversation, as for the Assistant.
    const pathname = useLocation({ select: location => location.pathname })
    const [dotBeside, setDotBeside] = useState<string>()
    const besidePageOfDot = dotBeside !== undefined && !isDotsPath(pathname)
    const onDots = isDotsPath(pathname) || besidePageOfDot
    const dotId = conversationDotId(pathname) ?? (besidePageOfDot ? dotBeside : undefined)
    /** Set while the person leaves the dots themselves: the page then takes the whole place. */
    const leavingDots = useRef(false)
    /** The page a dot was opened from: what is left by leaving it. */
    const beforeDots = useRef({ href: '', scroll: 0 })
    const isBesideDot = useRef(false)
    isBesideDot.current = besidePageOfDot
    useEffect(() => {
        let goesBack = false
        const stopListening = router.history.subscribe(({ action }) => {
            goesBack = action.type === 'BACK' || action.type === 'GO'
        })
        const stop = router.subscribe('onBeforeNavigate', ({ fromLocation, toLocation }) => {
            if (fromLocation === undefined) return
            const from = isDotsPath(fromLocation.pathname)
            const to = isDotsPath(toLocation.pathname)
            // Whatever leads out of a dot (a card, a link, the search) opens beside it. Going back
            // to where the person was before is leaving.
            if (from && !to)
                setDotBeside(
                    leavingDots.current || goesBack ? undefined : dotIdOfPath(fromLocation.pathname)
                )
            else if (!from && to && !isBesideDot.current)
                beforeDots.current = { href: fromLocation.href, scroll: window.scrollY }
        })
        return () => {
            stopListening()
            stop()
        }
    }, [router])
    async function leaveDots(href: string) {
        leavingDots.current = true
        try {
            if (!(await navigate(href))) return false
            setDotBeside(undefined)
            return true
        } finally {
            leavingDots.current = false
        }
    }
    const [paneOpen, setPaneOpen] = useState(false)
    const [lent, setLent] = useState(false)
    const lendConversation = useCallback(() => {
        setLent(true)
        // What a shared conversation is about is not decided from inside the editor.
        setSharedSelection(undefined)
        setNewScope({ kind: 'private' })
        return () => setLent(false)
    }, [])
    const browserLabsEnabled = useIsLabsFeatureEnabled('assistant-browser')
    const status = useQuery({
        queryKey: statusKey,
        queryFn: async ({ signal }) => {
            const response = await fetch('/api/assistant', { signal })
            const data = (await response.json()) as {
                enabled: boolean
                reason?: AssistantStatusReason
                hasConversation?: boolean
                defaultConnectionId?: string
                model?: string
                connections?: AssistantPickerConnection[]
                models?: AssistantModel[]
                browserEnabled?: boolean
                /** Present when the administrator enabled dictation. */
                transcription?: { maxSeconds: number }
            }
            const reason = data?.reason
            const outage =
                reason === 'handover' ||
                reason === 'leader_unreachable' ||
                reason === 'runtime_unavailable'
            if (
                typeof data?.enabled !== 'boolean' ||
                (!response.ok && !(response.status === 503 && !data.enabled && outage))
            )
                throw new Error('Assistant status is unavailable')
            return { ...data, reason: outage || reason === 'not_configured' ? reason : undefined }
        },
        staleTime: 5_000,
        refetchInterval: browserLabsEnabled && (mode === 'assistant' || paneOpen) ? 10_000 : false,
        refetchOnWindowFocus: 'always',
        refetchOnReconnect: 'always',
        retry: 1,
    })
    const statusConnections: readonly AssistantPickerConnection[] =
        status.data?.connections ??
        (status.data?.models && status.data.models.length > 0
            ? [
                  {
                      id: status.data.defaultConnectionId ?? '',
                      provider: 'openai-compatible',
                      label: '',
                      models: status.data.models,
                  },
              ]
            : [])
    const hasEnabledModels =
        status.data?.connections !== undefined
            ? status.data.connections.some(connection => connection.models.length > 0)
            : status.data?.models !== undefined
              ? status.data.models.length > 0
              : true
    const availability: AssistantAvailability = status.isError
        ? 'unreachable'
        : status.data === undefined
          ? 'loading'
          : !status.data.enabled
            ? (status.data.reason ?? 'unreachable')
            : !hasEnabledModels
              ? 'no-model'
              : 'ready'
    const enabled = availability === 'ready'
    const [mobile, setMobile] = useState(() => window.matchMedia('(width < 768px)').matches)
    useEffect(() => {
        const query = window.matchMedia('(width < 768px)')
        const update = () => setMobile(query.matches)
        query.addEventListener('change', update)
        return () => query.removeEventListener('change', update)
    }, [])
    const [beside, setBeside] = useState(false)
    const [preferences, setPreferences] = useState(() => readPanePreferences(userId))
    const [browserOpen, setBrowserOpen] = useState(false)
    const [browserOpenReason, setBrowserOpenReason] = useState<'person' | 'auto' | 'route'>(
        'person'
    )
    // Scope applied by the project browser route: a conversation id from
    // its ?conversation= address, or null for the project tab set.
    // Undefined until a route visit applies one.
    const [routeBrowserConversationId, setRouteBrowserConversationId] = useState<
        string | null | undefined
    >(undefined)
    const [browserPreferences, setBrowserPreferences] = useState(() =>
        readBrowserPanelPreferences(userId)
    )
    const [browserSurface, setBrowserSurface] = useState<'conversation' | 'browser'>('conversation')
    const [tablet, setTablet] = useState(
        () => window.matchMedia('(width >= 768px) and (width < 1024px)').matches
    )
    useEffect(() => {
        const query = window.matchMedia('(width >= 768px) and (width < 1024px)')
        const update = () => setTablet(query.matches)
        query.addEventListener('change', update)
        return () => query.removeEventListener('change', update)
    }, [])
    const browserClosedDuringTurn = useRef(false)
    const seenBrowserTools = useRef(new Set<string>())
    const studio = useRef({
        href: isInExtensionPanel() ? router.state.location.href : '',
        scroll: 0,
    })
    const besidePage = useRef({ href: '', scroll: 0 })
    const restoreScroll = useRef<number | null>(null)
    const readingPosition = useRef(Infinity)
    const [drafts, setDrafts] = useState<Record<string, string>>({})
    const [selected, setSelected] = useState<string>()
    const [newConversation, setNewConversation] = useState(false)
    const [newScope, setNewScope] = useState<SharedScope>({ kind: 'private' })
    const [sharedSelection, setSharedSelection] = useState<{ id: string; messageId?: string }>()
    const initiallyShared = useIsLabsFeatureEnabled(sharedAssistantFeature)
    const labsAccess = useQuery({
        queryKey: ['assistant-labs-access', userId],
        enabled: mode === 'assistant' || initiallyShared || paneOpen,
        queryFn: api.getInstanceAccess,
        refetchInterval: 5_000,
        refetchIntervalInBackground: true,
        retry: false,
    })
    const sharedEnabled =
        !labsAccess.isError &&
        (labsAccess.data?.enabledLabsFeatures.includes(sharedAssistantFeature) ?? initiallyShared)
    const [historySearch, setHistorySearch] = useState('')
    const [searchQuery, setSearchQuery] = useState('')
    const [messageTarget, setMessageTarget] = useState<{ id: string; messageId: string }>()
    const trimmedSearch = historySearch.trim()
    useEffect(() => {
        const timeout = setTimeout(() => setSearchQuery(trimmedSearch), 200)
        return () => clearTimeout(timeout)
    }, [trimmedSearch])
    const history = useQuery({
        queryKey: historyKey,
        enabled,
        queryFn: () => assistantRequest<{ conversations: AssistantHistoryRow[] }>('/conversations'),
    })
    const searching = enabled && trimmedSearch !== '' && searchQuery === trimmedSearch
    const results = useQuery({
        queryKey: ['assistant-history-search', userId, searchQuery],
        enabled: searching,
        queryFn: ({ signal }) =>
            assistantRequest<{ conversations: AssistantSearchResult[] }>(
                `/search?q=${encodeURIComponent(searchQuery)}`,
                { signal }
            ),
    })
    const watchShared = sharedEnabled && (mode === 'assistant' || paneOpen)
    const sharedHistory = useQuery({
        queryKey: [...sharedAssistantKey, 'history', userId],
        enabled: watchShared,
        queryFn: ({ signal }) => listSharedConversations(signal),
        refetchInterval: 5_000,
        refetchIntervalInBackground: true,
        retry: false,
    })
    const sharedResults = useQuery({
        queryKey: [...sharedAssistantKey, 'search', userId, searchQuery],
        enabled: watchShared && searching,
        queryFn: ({ signal }) => searchSharedConversations(searchQuery, signal),
        refetchInterval: 5_000,
        refetchIntervalInBackground: true,
        retry: false,
    })
    useEffect(() => {
        if (sharedEnabled) return
        // Turning shared conversations off mid-session closes the pane and returns to the
        // conversation list, as the pane's own back button does. Leaving the selection in place
        // showed a conversation that read as access lost.
        setSharedSelection(undefined)
        setNewConversation(false)
        setHistorySearch('')
        void client.cancelQueries({ queryKey: sharedAssistantKey }).then(() => {
            client.removeQueries({ queryKey: sharedAssistantKey })
        })
    }, [client, sharedEnabled])
    // A refetch of a status that never loaded reads as loading again: keep the last decision so
    // the stream is not torn down and reopened by its own invalidations.
    const [watchWorkspace, setWatchWorkspace] = useState(false)
    if (availability !== 'loading' && watchWorkspace !== (availability !== 'not_configured'))
        setWatchWorkspace(availability !== 'not_configured')
    const outageRef = useRef(false)
    outageRef.current =
        availability === 'handover' ||
        availability === 'leader_unreachable' ||
        availability === 'runtime_unavailable' ||
        availability === 'unreachable'
    // A finished turn may have added or removed a source: the open page's lists follow.
    const refreshProjectSources = useCallback(() => {
        void client.invalidateQueries({
            predicate: query =>
                query.queryKey[0] === 'project' &&
                (query.queryKey.includes('sources') || query.queryKey.includes('services')),
        })
    }, [client])
    useEffect(() => {
        if (!watchWorkspace) return
        const refreshStatus = () =>
            client.invalidateQueries(
                { queryKey: ['assistant-status', userId], exact: true },
                { cancelRefetch: false }
            )
        const refreshHistory = () =>
            Promise.all([
                client.invalidateQueries({ queryKey: ['assistant-history', userId], exact: true }),
                client.invalidateQueries({ queryKey: ['assistant-history-search', userId] }),
            ])
        // The other tabs of this person listen to the same stream: see shared-event-source.
        let source: ProjectRealtimeEventSourceLike | undefined
        let connected = false
        let retry: ReturnType<typeof setTimeout> | undefined
        let watchdog: ReturnType<typeof setTimeout> | undefined
        let failures = 0
        let attempted = false
        let lastActivity = Date.now()

        function disconnect() {
            clearTimeout(retry)
            clearTimeout(watchdog)
            source?.close()
            source = undefined
            connected = false
        }

        function reconnectIfNeeded() {
            if (connected && Date.now() - lastActivity < workspaceWatchdogMs) return
            disconnect()
            connect()
        }

        function onVisible() {
            if (document.visibilityState === 'visible') reconnectIfNeeded()
        }

        function connect() {
            const reconnecting = attempted
            attempted = true
            const connection = openEventSource('/api/assistant/stream?scope=workspace', {
                withCredentials: false,
            })
            source = connection
            function onError() {
                if (source !== connection) return
                disconnect()
                void refreshStatus()
                const delay = workspaceRetryMs[Math.min(failures++, workspaceRetryMs.length - 1)]!
                retry = setTimeout(connect, delay)
            }
            function resetWatchdog() {
                lastActivity = Date.now()
                clearTimeout(watchdog)
                watchdog = setTimeout(onError, workspaceWatchdogMs)
            }
            connection.addEventListener('open', () => {
                connected = true
                failures = 0
                resetWatchdog()
                if (reconnecting || outageRef.current) {
                    void refreshStatus().then(refreshHistory)
                    void client.invalidateQueries({ queryKey: dotsKey })
                }
            })
            connection.addEventListener('keepalive', resetWatchdog)
            connection.addEventListener('status', () => {
                resetWatchdog()
                void refreshStatus()
            })
            connection.addEventListener('history', () => {
                resetWatchdog()
                void refreshHistory()
                refreshProjectSources()
            })
            connection.addEventListener('dots', () => {
                resetWatchdog()
                void client.invalidateQueries({ queryKey: dotsKey })
                refreshProjectSources()
            })
            connection.addEventListener('error', onError)
            resetWatchdog()
        }
        connect()
        window.addEventListener('online', reconnectIfNeeded)
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            window.removeEventListener('online', reconnectIfNeeded)
            document.removeEventListener('visibilitychange', onVisible)
            disconnect()
        }
    }, [client, userId, watchWorkspace, refreshProjectSources])
    const conversations = history.data?.conversations ?? []
    const active =
        newConversation || sharedSelection
            ? undefined
            : selected === undefined
              ? conversations[0]
              : conversations.find(record => record.id === selected)
    const conversationId =
        newConversation || sharedSelection
            ? undefined
            : (active?.id ?? (history.isFetching ? selected : undefined))
    useEffect(() => {
        if (newConversation || sharedSelection) return
        if (selected === undefined && active) setSelected(active.id)
        if (selected !== undefined && !history.isFetching && history.data && !active)
            setSelected(history.data.conversations[0]?.id)
    }, [active, history.data, history.isFetching, newConversation, selected, sharedSelection])
    const draftKey = conversationId ?? ''
    const draft = drafts[draftKey] ?? ''
    async function refreshHistory() {
        await history.refetch()
        if (searching) await results.refetch()
    }
    function selectConversation(id: string, messageId?: string) {
        arrived.current = true
        if (tab) subject.current = { id, host: tab.host }
        // A person choosing a conversation takes the panel with it; any
        // route-applied browser scope stops applying. The browser route
        // re-applies its own scope right after calling this.
        setRouteBrowserConversationId(undefined)
        setSharedSelection(undefined)
        setNewConversation(false)
        setMessageTarget(messageId === undefined ? undefined : { id, messageId })
        readingPosition.current = Infinity
        setPendingSend(current => (current?.id === id ? current : null))
        setSelected(id)
    }
    async function createConversation(selection?: {
        readonly connectionId?: string
        readonly model?: string
        readonly reasoningLevel?: AssistantReasoningLevel | null
    }) {
        const created = await assistantRequest<AssistantHistoryRow>('/conversations', {
            method: 'POST',
            ...(selection === undefined
                ? {}
                : {
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify(selection),
                  }),
        })
        client.setQueryData<{ conversations: AssistantHistoryRow[] }>(historyKey, current => ({
            conversations: [created, ...(current?.conversations ?? [])],
        }))
        if (!draftKey) {
            setDrafts(current => ({ ...current, [created.id]: current[''] ?? '', '': '' }))
        }
        setHistorySearch('')
        selectConversation(created.id)
        await refreshHistory()
        return created.id
    }
    async function updateConversation(
        id: string,
        values: {
            connectionId?: string
            model?: string
            reasoningLevel?: AssistantReasoningLevel | null
            title?: string
            pinned?: boolean
        }
    ) {
        await assistantRequest(`/conversations/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(values),
        })
        await refreshHistory()
    }
    async function deleteConversation(id: string) {
        await assistantRequest(`/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' })
        if (subject.current?.id === id) rememberSubject(undefined)
        if (selected === id) setSelected(undefined)
        await refreshHistory()
    }
    const [stream, setStream] = useState({ id: conversationId, state: emptyState })
    const state = stream.id === conversationId ? stream.state : emptyState
    const [pendingSend, setPendingSend] = useState<{
        readonly id: string | undefined
        readonly startedAt: number
    } | null>(null)
    const pendingSendStartedAt =
        pendingSend !== null &&
        (pendingSend.id === undefined || pendingSend.id === conversationId) &&
        !state.running
            ? pendingSend.startedAt
            : null
    const working = isAssistantWorking(state, pendingSendStartedAt !== null)
    const tab = usePanelTab()
    const subject = useRef<PanelSubject | undefined>(undefined)
    const arrived = useRef(!isInExtensionPanel())
    const [liveId, setLiveId] = useState<string>()
    function rememberSubject(next: PanelSubject | undefined) {
        subject.current = next
        savePanelSubject(userId, next)
    }
    useEffect(() => {
        if (!tab || !conversationId) return
        if (subject.current?.id !== conversationId) {
            const saved = readPanelSubject(userId)
            subject.current =
                saved?.id === conversationId ? saved : { id: conversationId, host: tab.host }
        }
        // A task can end on another site. Keep both ends available for a follow-up.
        if (tab.working ?? state.running) {
            rememberSubject({ ...subject.current, destination: tab.host })
        }
    }, [conversationId, tab, state.running, userId])
    const panelActivity = {
        running: liveId === conversationId ? state.running : undefined,
        approvals: state.approvals.length,
        pending: active?.pending ?? 0,
        sending: pendingSend !== null,
        draft: draft || drafts[''] || '',
    }
    useEffect(() => {
        if (arrived.current || !history.data) return
        // Replayed history can arrive before the first live answer or approval.
        if (active && liveId !== active.id) return
        arrived.current = true
        if (
            active &&
            startsPanelConversation(panelActivity, tab, { ageMs: Date.now() - active.updatedAt })
        )
            setNewConversation(true)
    }, [active, history.data, liveId, panelActivity, tab])

    function startConversation(scope: SharedScope = { kind: 'private' }) {
        setSharedSelection(undefined)
        setNewScope(scope)
        setNewConversation(true)
        setHistorySearch('')
        setMessageTarget(undefined)
        readingPosition.current = Infinity
    }
    function setDraft(value: string) {
        // Browsing alone changes nothing. Put the first edit in the new draft in the same render.
        if (
            value !== '' &&
            conversationId &&
            subject.current?.id === conversationId &&
            startsPanelConversation(panelActivity, tab, subject.current)
        ) {
            startConversation()
            setDrafts(current => ({ ...current, '': value }))
            return
        }
        setDrafts(current => ({ ...current, [draftKey]: value }))
    }
    const liveToolList = state.activity?.tools ?? []
    const agentBrowserActive =
        state.running && liveToolList.some(tool => tool.name.startsWith('browser_'))
    const wasRunning = useRef(false)
    useEffect(() => {
        if (state.running && !wasRunning.current) {
            browserClosedDuringTurn.current = false
            seenBrowserTools.current.clear()
        }
        if (!state.running && wasRunning.current) {
            seenBrowserTools.current.clear()
        }
        wasRunning.current = state.running
    }, [state.running])
    // A finished reply earns a soft cue, and a browser alert while this tab is
    // hidden. The run must be over, not only paused for approval, and a failed
    // run gets neither the ready chime nor the ready alert.
    const wasWorking = useRef(false)
    useEffect(() => {
        if (wasWorking.current && !working && !state.running && state.failure === null) {
            playSoundCue('assistant-done')
            sendBrowserNotification(
                m.notification_assistant_done_title(),
                m.notification_assistant_done_body()
            )
            refreshProjectSources()
        }
        wasWorking.current = working
    }, [working, state.running, state.failure, refreshProjectSources])
    // The panel opens by itself when the Assistant starts using the browser
    // in this conversation. It never takes focus, it never reopens after the
    // person closed it during the same turn, and on a phone it stays a strip
    // above the composer instead of pushing over the conversation.
    useEffect(() => {
        let freshBrowserTool = false
        for (const tool of liveToolList) {
            if (!tool.name.startsWith('browser_')) continue
            const marker = tool.id
            if (!seenBrowserTools.current.has(marker)) {
                seenBrowserTools.current.add(marker)
                freshBrowserTool = true
            }
        }
        if (!freshBrowserTool || !state.running) return
        if (browserOpen || browserClosedDuringTurn.current) return
        if (!browserPreferences.autoOpen || mobile) return
        if (sharedSelection || newConversation) return
        if (conversationId === undefined) return
        setBrowserOpenReason('auto')
        setBrowserOpen(true)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- tool markers own the trigger
    }, [
        liveToolList,
        state.running,
        browserOpen,
        browserPreferences.autoOpen,
        mobile,
        sharedSelection,
        newConversation,
        conversationId,
    ])
    const [visited, setVisited] = useState(mode === 'assistant')
    const [pageVisible, setPageVisible] = useState(() => document.visibilityState === 'visible')
    useEffect(() => {
        let leaving: ReturnType<typeof setTimeout> | undefined
        const update = () => {
            clearTimeout(leaving)
            if (document.visibilityState === 'visible') setPageVisible(true)
            // A glance at another tab costs nothing.
            else leaving = setTimeout(() => setPageVisible(false), 3_000)
        }
        document.addEventListener('visibilitychange', update)
        return () => {
            clearTimeout(leaving)
            document.removeEventListener('visibilitychange', update)
        }
    }, [])
    const assistant = mode === 'assistant' || onDots
    const pageIsBeside = onDots ? besidePageOfDot : beside
    const split = assistant && enabled && pageIsBeside && !mobile
    const phonePage = assistant && pageIsBeside && mobile
    const showConversation = assistant ? !phonePage && !onDots : enabled && paneOpen && !mobile
    const showDot = enabled && dotId !== undefined && !phonePage
    const boundedPage =
        split || (onDots && !phonePage) || (enabled && !assistant && paneOpen && !mobile)

    const legacyStream = !status.data?.models && status.data?.hasConversation === true
    const watchConversation =
        enabled &&
        !onDots &&
        !newConversation &&
        !sharedSelection &&
        (conversationId !== undefined || legacyStream) &&
        // A browser holds six connections to a site over plain HTTP, all its tabs together, and
        // this one cannot be shared. Out of sight it is kept only for an answer on its way.
        (pageVisible || isAssistantWorking(state, pendingSend !== null))
    useEffect(() => {
        if (!watchConversation) return
        const suffix = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''
        let source: EventSource | undefined
        let retry: ReturnType<typeof setTimeout> | undefined
        let failures = 0
        function connect() {
            let replaceOnNextFrame = false
            const stream = new EventSource(`/api/assistant/stream${suffix}`)
            source = stream
            stream.onopen = () => {
                failures = 0
                replaceOnNextFrame = true
            }
            stream.addEventListener('frame', event => {
                const frame = JSON.parse((event as MessageEvent<string>).data) as Frame
                if (frame.running !== undefined) setLiveId(conversationId)
                const replacing = replaceOnNextFrame
                replaceOnNextFrame = false
                setStream(current => applyStreamFrame(current, conversationId, frame, replacing))
                if (
                    frame.running === true ||
                    (frame.running === false &&
                        (frame.entries?.some(entry => entry.role === 'assistant') ||
                            frame.failure != null))
                ) {
                    setPendingSend(current =>
                        current !== null &&
                        (current.id === undefined || current.id === conversationId)
                            ? null
                            : current
                    )
                }
            })
            stream.onerror = () => {
                // A handover may return 503, which ends native EventSource reconnects.
                if (stream.readyState !== EventSource.CLOSED) return
                if (failures === 0) {
                    void client.invalidateQueries({
                        queryKey: ['assistant-status', userId],
                        exact: true,
                    })
                }
                retry = setTimeout(
                    connect,
                    failures === 0 ? 2_000 : Math.min(60_000, 15_000 * 2 ** (failures - 1))
                )
                failures++
            }
        }
        connect()
        return () => {
            clearTimeout(retry)
            source?.close()
        }
    }, [client, watchConversation, conversationId, userId])

    function currentHref() {
        return router.state.location.href
    }

    async function navigate(href: string) {
        const previous = currentHref()
        if (href === previous) return true
        await router.navigate({ href, resetScroll: false })
        return currentHref() !== previous
    }

    function pagePosition() {
        const column = document.querySelector('[data-dashboard-scroll]')
        return {
            href: currentHref(),
            scroll: boundedPage ? (column?.scrollTop ?? 0) : window.scrollY,
        }
    }

    async function showAssistant() {
        if (phonePage) {
            await closeBeside()
            return
        }
        if (onDots) {
            if (mode === 'studio') studio.current = beforeDots.current
            if (!(await leaveDots(beforeDots.current.href || '/dashboard'))) return
            setVisited(true)
            setMode('assistant')
            return
        }
        if (assistant) return
        const previous = pagePosition()
        if (enabled && besidePage.current.href && !mobile) {
            if (!(await navigate(besidePage.current.href))) return
            restoreScroll.current = besidePage.current.scroll
            setBeside(true)
        }
        studio.current = previous
        setVisited(true)
        setMode('assistant')
    }

    async function showStudio(href?: string) {
        if (phonePage && href === undefined) return
        if (onDots) {
            const back = mode === 'studio' ? beforeDots.current : studio.current
            if (!(await leaveDots(href ?? (back.href || '/dashboard')))) return
            restoreScroll.current = href === undefined ? back.scroll : 0
            setBeside(false)
            setMode('studio')
            return
        }
        if (!assistant || phonePage) return
        if (beside) besidePage.current = pagePosition()
        if (!(await navigate(href ?? studio.current.href))) return
        restoreScroll.current = href === undefined ? studio.current.scroll : 0
        setBeside(false)
        setMode('studio')
    }

    async function openBeside(href: string) {
        if (!(await navigate(href))) return
        if (onDots) {
            restoreScroll.current = 0
            return
        }
        if (assistant) {
            besidePage.current = { href: currentHref(), scroll: 0 }
            restoreScroll.current = 0
            setBeside(true)
        }
    }

    async function closeBeside() {
        if (dotBeside !== undefined && onDots) {
            await navigate(dotPath(dotBeside))
            return
        }
        if (!(await navigate(studio.current.href))) return
        besidePage.current = { href: '', scroll: 0 }
        setBeside(false)
    }

    function togglePane() {
        const column = document.querySelector('[data-dashboard-scroll]')
        restoreScroll.current = paneOpen ? (column?.scrollTop ?? 0) : window.scrollY
        setVisited(true)
        setPaneOpen(open => !open)
    }

    /** The scope a fresh conversation for this project starts in: the remembered channel
     * scope when one was chosen for it, else the project itself. */
    function projectScope(projectId: string): SharedScope {
        let scope: SharedScope = { kind: 'project', projectId }
        try {
            const raw = localStorage.getItem(`postdot:assistant-scope:${userId}:${projectId}`)
            const previous = raw === null ? null : (JSON.parse(raw) as SharedScope)
            if (
                previous?.kind === 'channel' &&
                previous.projectId === projectId &&
                previous.channelId
            )
                scope = previous
        } catch {
            // Use the explicitly chosen project when the preference is unavailable.
        }
        return scope
    }

    return {
        availability,
        enabled,
        assistant,
        /** A dot is open, on one of its pages or beside another page. */
        onDots,
        /** The dot whose conversation is at hand, and whether it is on screen. */
        dotId,
        showDot,
        split,
        phonePage,
        showConversation,
        boundedPage,
        mobile,
        visited,
        preferences,
        restoreScroll,
        readingPosition,
        state,
        working,
        pendingSendStartedAt,
        beginPendingSend(id?: string) {
            setPendingSend({ id, startedAt: Date.now() })
        },
        attachPendingSend(id: string) {
            if (tab) rememberSubject({ id, host: tab.host })
            setPendingSend(current => (current ? { id, startedAt: current.startedAt } : null))
        },
        clearPendingSend() {
            setPendingSend(null)
        },
        draft,
        setDraft,
        clearDraft(id: string, sent: string) {
            setDrafts(current => (current[id] === sent ? { ...current, [id]: '' } : current))
        },
        browserEnabled: status.data?.browserEnabled === true,
        transcription: status.data?.transcription,
        showAssistant,
        showStudio,
        openBeside,
        closeBeside,
        togglePane,
        /** The conversation is shown somewhere else, such as beside the image editor. */
        lent,
        /** Takes the conversation; what it returns gives it back. */
        lendConversation,
        updatePreferences(next: PanePreferences) {
            setPreferences(next)
            savePanePreferences(userId, next)
        },
        browserOpen,
        browserOpenReason,
        routeBrowserConversationId,
        setRouteBrowserConversationId,
        browserPreferences,
        browserSurface,
        setBrowserSurface,
        tablet,
        agentBrowserActive,
        openBrowser(reason: 'person' | 'auto' | 'route' = 'person') {
            browserClosedDuringTurn.current = false
            setBrowserOpenReason(reason)
            setBrowserOpen(true)
            if (reason !== 'auto' && tablet) setBrowserSurface('browser')
        },
        closeBrowser() {
            if (state.running) browserClosedDuringTurn.current = true
            setRouteBrowserConversationId(undefined)
            setBrowserOpen(false)
        },
        updateBrowserPreferences(next: BrowserPanelPreferences) {
            setBrowserPreferences(next)
            saveBrowserPanelPreferences(userId, next)
        },
        refreshStatus: status.refetch,
        invalidateStatus: () => client.invalidateQueries({ queryKey: statusKey, exact: true }),
        userId,
        sharedEnabled,
        sharedSelection,
        newConversation,
        newScope,
        setNewScope,
        sharedHistory:
            watchShared && !sharedHistory.isError ? (sharedHistory.data?.conversations ?? []) : [],
        sharedSearchResults:
            watchShared && searching && !sharedResults.isError
                ? (sharedResults.data?.results ?? [])
                : [],
        sharedSearchPending: watchShared && searching && sharedResults.isPending,
        sharedHistoryError:
            watchShared && (searching ? sharedResults.isError : sharedHistory.isError),
        async refreshSharedHistory() {
            await client.invalidateQueries({ queryKey: sharedAssistantKey })
        },
        startConversation,
        rememberSharedScope(scope: SharedScope) {
            for (const project of scopeProjects(scope)) {
                if (scope.kind === 'cross_project') continue
                try {
                    localStorage.setItem(
                        `postdot:assistant-scope:${userId}:${project}`,
                        JSON.stringify(scope)
                    )
                } catch {
                    // Saved preferences are optional.
                }
            }
        },
        startSharedConversation(projectId: string) {
            setSharedSelection(undefined)
            setNewScope(projectScope(projectId))
            setNewConversation(true)
            setHistorySearch('')
        },
        /**
         * Hand a composer draft over to the Assistant: a fresh project-scoped conversation
         * with the prompt prefilled in its draft input. Nothing is sent; the person reviews
         * the prefill and sends it (or edits it away) themselves. On a phone the pane cannot
         * sit beside the composer, so the full-page Assistant opens instead.
         */
        openComposerHandoff(projectId: string, prompt: string) {
            setSharedSelection(undefined)
            setNewScope(projectScope(projectId))
            setNewConversation(true)
            setHistorySearch('')
            setMessageTarget(undefined)
            readingPosition.current = Infinity
            setDrafts(current => ({ ...current, '': prompt }))
            setVisited(true)
            if (mobile) {
                void showAssistant()
                return
            }
            setPaneOpen(true)
        },
        selectSharedConversation(id: string, messageId?: string) {
            setNewConversation(false)
            setSharedSelection(messageId === undefined ? { id } : { id, messageId })
        },
        returnToConversations() {
            setSharedSelection(undefined)
            setNewConversation(false)
            setHistorySearch('')
        },
        history: conversations,
        historyError: trimmedSearch === '' ? history.isError : searching && results.isError,
        searchResults: searching ? (results.data?.conversations ?? []) : [],
        searchPending: enabled && trimmedSearch !== '' && (!searching || results.isPending),
        messageTarget: messageTarget?.id === conversationId ? messageTarget : undefined,
        historySearch,
        setHistorySearch,
        active,
        connections: statusConnections,
        models: status.data?.models ?? [],
        defaultConnectionId: status.data?.defaultConnectionId ?? '',
        defaultModel: status.data?.model,
        hasHistory: conversations.length > 0 || status.data?.hasConversation === true,
        conversationId,
        selectConversation,
        hasConversationId: (id: string) => conversations.some(record => record.id === id),
        createConversation,
        updateConversation,
        deleteConversation,
        refreshHistory,
        async clearHistory() {
            await assistantRequest('/history', { method: 'DELETE' })
            if (isInExtensionPanel()) rememberSubject(undefined)
            setSelected(undefined)
            setDrafts({})
            setHistorySearch('')
            client.setQueryData(historyKey, { conversations: [] })
            await status.refetch()
            if (enabled) await history.refetch()
        },
    }
}

const AssistantWorkspaceContext = createContext<ReturnType<typeof useWorkspace> | null>(null)

export function AssistantWorkspaceProvider({
    userId,
    children,
}: {
    readonly userId: string
    readonly children: ReactNode
}) {
    const [client] = useState(() => new QueryClient())
    return (
        <QueryClientProvider client={client}>
            <DotsClient value={client}>
                <AssistantWorkspaceState userId={userId}>{children}</AssistantWorkspaceState>
            </DotsClient>
        </QueryClientProvider>
    )
}

function AssistantWorkspaceState({
    userId,
    children,
}: {
    readonly userId: string
    readonly children: ReactNode
}) {
    return (
        <AssistantWorkspaceContext.Provider value={useWorkspace(userId)}>
            {children}
        </AssistantWorkspaceContext.Provider>
    )
}

export function useAssistantWorkspace() {
    const workspace = useContext(AssistantWorkspaceContext)
    if (!workspace) throw new Error('Assistant workspace requires the dashboard session')
    return workspace
}

/** The workspace when a dashboard session provides one, else null. Composer surfaces use
 * this so their Assistant actions simply stay hidden outside the dashboard. */
export function useAssistantWorkspaceOptional() {
    return useContext(AssistantWorkspaceContext)
}
