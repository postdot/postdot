import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

import { applyFrame, emptyState, type Frame } from '@/lib/assistant-conversation'
import {
    readPanePreferences,
    savePanePreferences,
    type PanePreferences,
} from '@/lib/assistant-layout'

function useWorkspace(userId: string) {
    const router = useRouter()
    const status = useQuery({
        queryKey: ['assistant-status', userId],
        queryFn: async ({ signal }) => {
            const response = await fetch('/api/assistant', { signal })
            if (!response.ok) return { enabled: false, hasConversation: false }
            return (await response.json()) as { enabled: boolean; hasConversation?: boolean }
        },
        staleTime: 5 * 60_000,
    })
    const enabled = status.data?.enabled === true
    const [mode, setMode] = useState<'studio' | 'assistant'>('studio')
    const [mobile, setMobile] = useState(() => window.matchMedia('(width < 768px)').matches)
    useEffect(() => {
        const query = window.matchMedia('(width < 768px)')
        const update = () => setMobile(query.matches)
        query.addEventListener('change', update)
        return () => query.removeEventListener('change', update)
    }, [])
    const [paneOpen, setPaneOpen] = useState(false)
    const [beside, setBeside] = useState(false)
    const [preferences, setPreferences] = useState(() => readPanePreferences(userId))
    const studio = useRef({ href: '', scroll: 0 })
    const besidePage = useRef({ href: '', scroll: 0 })
    const restoreScroll = useRef<number | null>(null)
    const readingPosition = useRef(Infinity)
    const [draft, setDraft] = useState('')
    const [state, setState] = useState(emptyState)
    const [generation, setGeneration] = useState(0)
    const [visited, setVisited] = useState(false)
    const assistant = enabled && mode === 'assistant'
    const split = assistant && beside && !mobile
    const phonePage = assistant && beside && mobile
    const showConversation = enabled && (assistant ? !phonePage : paneOpen && !mobile)
    const boundedPage = split || (enabled && !assistant && paneOpen && !mobile)

    const watchConversation = enabled && (visited || status.data?.hasConversation === true)
    useEffect(() => {
        if (!watchConversation) return
        const source = new EventSource('/api/assistant/stream')
        source.addEventListener('frame', event => {
            const frame = JSON.parse((event as MessageEvent<string>).data) as Frame
            setState(current => applyFrame(current, frame))
        })
        return () => source.close()
    }, [watchConversation, generation])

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
        if (assistant) return
        const previous = pagePosition()
        if (besidePage.current.href && !mobile) {
            if (!(await navigate(besidePage.current.href))) return
            restoreScroll.current = besidePage.current.scroll
            setBeside(true)
        }
        studio.current = previous
        setVisited(true)
        setMode('assistant')
    }

    async function showStudio() {
        if (!assistant || phonePage) return
        if (beside) besidePage.current = pagePosition()
        if (!(await navigate(studio.current.href))) return
        restoreScroll.current = studio.current.scroll
        setBeside(false)
        setMode('studio')
    }

    async function openBeside(href: string) {
        if (!(await navigate(href))) return
        if (assistant) {
            besidePage.current = { href: currentHref(), scroll: 0 }
            restoreScroll.current = 0
            setBeside(true)
        }
    }

    async function closeBeside() {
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

    return {
        enabled,
        assistant,
        split,
        phonePage,
        showConversation,
        boundedPage,
        mobile,
        visited,
        paneOpen,
        preferences,
        restoreScroll,
        readingPosition,
        state,
        draft,
        setDraft,
        showAssistant,
        showStudio,
        openBeside,
        closeBeside,
        togglePane,
        updatePreferences(next: PanePreferences) {
            setPreferences(next)
            savePanePreferences(userId, next)
        },
        refreshStatus: status.refetch,
        restartStream() {
            setState(emptyState)
            setGeneration(value => value + 1)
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
            <AssistantWorkspaceState userId={userId}>{children}</AssistantWorkspaceState>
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
