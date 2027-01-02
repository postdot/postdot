import { displayAssistantReferences, placesOf, type BlockPlace } from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { BookIcon } from '@solar-icons/react/linear/book'
import { BookmarkIcon } from '@solar-icons/react/linear/bookmark'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { GraphUpIcon } from '@solar-icons/react/linear/graph-up'
import { LetterIcon } from '@solar-icons/react/linear/letter'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useMutation } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
    Fragment,
    memo,
    useCallback,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react'

import { AssistantBlockView } from '@/components/assistant-block'
import { CopyMessageButton } from '@/components/assistant-copy-button'
import { AssistantMarkdown } from '@/components/assistant-markdown'
import { AssistantUserMessage } from '@/components/assistant-message-parts'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { AssistantPaneControls } from '@/components/assistant-workspace-controls'
import { FaceOf } from '@/components/dot-face'
import { DotCardView } from '@/components/dots/dot-card'
import { DotComposer } from '@/components/dots/dot-composer'
import { DotFindBar, type DotFind } from '@/components/dots/dot-find-bar'
import {
    estimateLineHeight,
    lineGapPx,
    mergeRanges,
    prefixOffsets,
    windowRange,
    type LineRange,
} from '@/components/dots/dot-line-window'
import { RemoveDot } from '@/components/dots/dot-remove'
import { useFoundWords } from '@/components/dots/found-words'
import { useDotConversation, useOnline } from '@/components/dots/use-dot-conversation'
import { EmptyState } from '@/components/empty-state'
import { VersionsLeftAnswers } from '@/components/post-versions'
import { SourcePagesLine } from '@/components/sources/source-pages'
import { api } from '@/lib/api'
import { assistantActionLabel } from '@/lib/assistant-action-labels'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { useDashboardGlobal, useIsLabsFeatureEnabled } from '@/lib/dashboard-context'
import { readDashboardScope } from '@/lib/dashboard-scope'
import { formatViewerDateTime, getBrowserTimeZone } from '@/lib/date-time'
import {
    dayLabel,
    dayOf,
    dotLinesKey,
    dotRequest,
    DotRequestError,
    dotsKey,
    newBotLabel,
    readLinesAround,
    sameCause,
    shownLines,
    useDotChange,
    useDotsClient,
    useDots,
    wentSilent,
    type Dot,
    type DotCard,
    type DotCardAnswer,
    type DotCauseKind,
    type DotConversation,
    type DotLine,
} from '@/lib/dots'
import { createDateTimeFormatter, formatList } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { getModifierKey } from '@/lib/shortcuts'
import * as m from '@/paraglide/messages.js'

/** The projects the dot takes care of, among those the person can open. */
export function useDotProjects(dot: Dot | undefined) {
    const { projects } = useDashboardGlobal()
    if (dot === undefined) return []
    return dot.projects === 'all'
        ? projects
        : projects.filter(project => dot.projects.includes(project.id))
}

export function DotConversationPage({
    dotId,
    line,
    visible,
}: {
    readonly dotId: string
    /** Out of sight while a page takes its place on a narrow screen. */
    readonly visible: boolean
    readonly line: number | undefined
}) {
    const workspace = useAssistantWorkspace()
    const list = useDots(workspace.enabled)
    const dot = list.data?.dots.find(item => item.id === dotId)
    if (dot !== undefined)
        return (
            <Conversation
                dot={dot}
                stopped={list.data?.stopped === true}
                target={line}
                visible={visible}
            />
        )
    if (list.isPending)
        return (
            <p role="status" className="sr-only">
                {m.common_loading()}
            </p>
        )
    return <DotMissing failed={list.isError} onRetry={() => void list.refetch()} />
}

/** The dot was removed, belongs to somebody else, or could not be read. */
export function DotMissing({
    failed,
    onRetry,
}: {
    readonly failed: boolean
    readonly onRetry: () => void
}) {
    return (
        <div className="flex h-full items-center justify-center">
            <EmptyState
                titleLevel={1}
                title={failed ? m.common_error_title() : m.dot_missing_title()}
                action={
                    failed ? (
                        <Button onClick={onRetry}>{m.common_retry()}</Button>
                    ) : (
                        <Link to="/dashboard/bots/new" className={buttonVariants()}>
                            {newBotLabel()}
                        </Link>
                    )
                }
            />
        </div>
    )
}

const causeIcons: Readonly<Record<DotCauseKind, typeof ClockCircleIcon>> = {
    wake: ClockCircleIcon,
    reminder: ClockCircleIcon,
    comment: ChatRoundIcon,
    published: LetterIcon,
    failed: DangerTriangleIcon,
    results: GraphUpIcon,
    article: DocumentTextIcon,
    source: BookIcon,
    card_failed: DangerTriangleIcon,
}

/** Why it speaks when nobody had written to it. */
function causeText(
    { kind, what, at }: NonNullable<DotLine['cause']>,
    saidAt: number,
    locale: string
): string | null {
    switch (kind) {
        case 'reminder':
            return at === undefined
                ? m.dot_reminder_label()
                : m.dot_cause_reminder_label({
                      // The day is above it, unless Postdot was stopped and it comes later.
                      time:
                          dayOf(at) === dayOf(saidAt)
                              ? createDateTimeFormatter(locale, {
                                    timeStyle: 'short',
                                    timeZone: getBrowserTimeZone(),
                                }).format(at)
                              : formatViewerDateTime(at, locale),
                  })
        case 'wake':
            return what === '' ? null : what
        case 'comment':
            return m.dot_cause_comment_label({ what })
        case 'published':
            return m.dot_cause_published_label({ what })
        case 'failed':
            return m.dot_cause_failed_label({ what })
        case 'results':
            return m.dot_cause_results_label({ what })
        case 'article':
            return m.dot_cause_article_label({ what })
        case 'source':
            return m.dot_cause_source_label({ what })
        case 'card_failed':
            return m.dot_cause_card_label()
        default:
            // A newer server may know more reasons: the message matters, not its reason.
            return null
    }
}

function Cause({
    cause,
    saidAt,
}: {
    readonly cause: NonNullable<DotLine['cause']>
    readonly saidAt: number
}) {
    const { locale } = useLanguage()
    const text = causeText(cause, saidAt, locale)
    if (text === null) return null
    const Icon = causeIcons[cause.kind]
    return (
        <p className="flex items-start gap-1.5 text-[13px] text-muted-foreground">
            <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <bdi className="min-w-0 break-words">{text}</bdi>
        </p>
    )
}

/** Given the focus, read on from the top of the screen, or only shown while they type elsewhere. */
type Reach = 'focus' | 'top' | 'center'

interface Place {
    readonly line: string
    readonly top: number
    readonly fromEnd: number
}
/** Where the person reads in each conversation, while Studio stays open. */
const readingPlaces = new Map<string, Place>()

function placeIn(element: HTMLElement, fromEnd: number): Place {
    const rect = element.getBoundingClientRect()
    for (const line of element.querySelectorAll<HTMLElement>('[data-line]')) {
        const { top, bottom } = line.getBoundingClientRect()
        if (bottom > rect.top && top < rect.bottom)
            return { line: line.dataset.line!, top: top - rect.top, fromEnd }
    }
    return { line: '', top: 0, fromEnd }
}

const nothingFound: DotFind = { words: '', line: undefined }

function Conversation({
    dot,
    stopped,
    target,
    visible,
}: {
    readonly dot: Dot
    readonly visible: boolean
    readonly stopped: boolean
    readonly target: number | undefined
}) {
    const { locale } = useLanguage()
    const client = useDotsClient()
    const navigate = useNavigate()
    const workspace = useAssistantWorkspace()
    const { userId, split } = workspace
    const watches = useIsLabsFeatureEnabled('assistant-browser') && workspace.browserEnabled
    const browses = dot.browser.projectId !== null
    const { lines, readOlder, readNewer, jumpToLine, goNewest, live, connected } =
        useDotConversation(dot.id)
    const online = useOnline()
    const change = useDotChange(dot.id)
    const projects = useDotProjects(dot)
    const known = lines.data
    const knownLines = known?.lines
    const shown = useMemo(() => shownLines(knownLines ?? []), [knownLines])
    const places = useMemo(
        () =>
            placesOf(
                shown,
                line => ({
                    block: line.block,
                    theirs: line.author === 'person' && line.kind === 'said',
                }),
                lines.dataUpdatedAt
            ),
        [shown, lines.dataUpdatedAt]
    )
    const scroller = useRef<HTMLDivElement>(null)
    /** How far from the end the person reads; the end follows what arrives. */
    const fromEnd = useRef(target === undefined ? (readingPlaces.get(dot.id)?.fromEnd ?? 0) : 0)
    const [away, setAway] = useState(false)
    const [finding, setFinding] = useState(false)
    const [find, setFind] = useState<DotFind>(nothingFound)
    const findField = useRef<HTMLInputElement>(null)
    useFoundWords(scroller, find)
    /** Where the unread lines started when they came in; it stays while they are here. */
    const [unreadFrom] = useState(() => dot.unread?.lineId)
    const [erasing, setErasing] = useState<DotLine>()
    const [gone, setGone] = useState(false)
    const [removing, setRemoving] = useState(false)
    const address = `/${encodeURIComponent(dot.id)}`
    const remembered = readDashboardScope(userId)?.projectId
    const project = projects.find(item => item.id === remembered) ?? projects[0]
    const running = live.running || dot.working !== null
    const last = known?.lines.at(-1)
    // Under what they had read; nothing to tell apart when all of it is new.
    const unreadLine =
        unreadFrom === undefined || (shown[0]?.id ?? Infinity) >= unreadFrom
            ? undefined
            : shown.find(line => line.id >= unreadFrom && line.author !== 'person')?.id
    const atNewest = known?.hasNewer !== true

    // Only the lines near the screen are drawn. The heights of drawn lines are
    // measured and kept; the rest is held by spacers of their estimated height.
    const [viewTop, setViewTop] = useState(0)
    const [viewHeight, setViewHeight] = useState(0)
    const [heightVersion, setHeightVersion] = useState(0)
    const heights = useRef(new Map<number, number>())
    const heightsOf = useRef(dot.id)
    if (heightsOf.current !== dot.id) {
        heightsOf.current = dot.id
        heights.current = new Map()
    }
    /** The line the window is placed on: a linked line, or where reading was left. */
    const [around, setAround] = useState<number | undefined>(() =>
        target === undefined ? Number(readingPlaces.get(dot.id)?.line) || undefined : target
    )
    const aroundRef = useRef(around)
    /** A jump or a coming back is under way: the jump sets the place, nothing keeps another. */
    const jumping = useRef(false)
    const [focusLine, setFocusLine] = useState<number | null>(null)
    const [selectionLines, setSelectionLines] = useState<readonly [number, number] | null>(null)
    const selectionKept = useRef<readonly [number, number] | null>(null)
    /**
     * The line at the top of the screen. The window follows this line, not a
     * pixel count, so lines arriving above by a page keep the same lines drawn.
     */
    const [anchorId, setAnchorId] = useState<number | null>(null)
    const viewTopRef = useRef(0)
    const viewHeightRef = useRef(0)
    const renderedRange = useRef<LineRange>({ start: 0, end: 0 })
    const offsetsRef = useRef<readonly number[]>([])
    const heightsListRef = useRef<readonly number[]>([])
    const shownRef = useRef<readonly DotLine[]>([])

    function syncViewTop(element: HTMLElement, anchorLine?: number) {
        viewTopRef.current = element.scrollTop
        setViewTop(element.scrollTop)
        if (anchorLine !== undefined) setAnchorId(anchorLine)
        else {
            const place = placeIn(element, fromEnd.current)
            if (place.line !== '') setAnchorId(Number(place.line))
        }
    }

    function overscanFor(viewport: number) {
        return Math.max(1500, viewport * 2.5)
    }

    /** Draws the window for a new scroll position, only when the drawn lines change. */
    function updateWindow(element: HTMLElement) {
        const wasAround = aroundRef.current !== undefined && !jumping.current
        if (wasAround) setAround(undefined)
        if (jumping.current) return
        const offsets = offsetsRef.current
        const heightsList = heightsListRef.current
        let index = offsets.findIndex((offset, at) => offset + heightsList[at]! > element.scrollTop)
        if (index === -1) index = shownRef.current.length - 1
        const range =
            index < 0
                ? { start: 0, end: 0 }
                : windowRange(
                      offsets,
                      heightsList,
                      offsets[index]!,
                      element.clientHeight,
                      overscanFor(element.clientHeight)
                  )
        const rendered = renderedRange.current
        if (wasAround || rendered.start !== range.start || rendered.end !== range.end)
            syncViewTop(element, index >= 0 ? shownRef.current[index]!.id : undefined)
    }

    /** Remembers how tall the drawn lines are; true when any of them changed. */
    function measureRows(element: HTMLElement): boolean {
        let changed = false
        for (const row of element.querySelectorAll<HTMLElement>('[data-line]')) {
            const id = Number(row.dataset.line)
            if (!Number.isSafeInteger(id) || id <= 0) continue
            let height = row.offsetHeight + lineGapPx
            const before = row.previousElementSibling
            if (before instanceof HTMLElement && before.dataset.day !== undefined)
                height += before.offsetHeight + lineGapPx
            if (Math.abs((heights.current.get(id) ?? -1) - height) > 0.5) {
                heights.current.set(id, height)
                changed = true
            }
        }
        return changed
    }

    useLayoutEffect(() => {
        const element = scroller.current
        if (element !== null && measureRows(element)) setHeightVersion(version => version + 1)
    })

    // What the person looks at stays where it is. After every drawing, the line
    // recorded on the last scroll is put back at its offset: older lines arriving
    // above, a picture loading, a narrower frame beside, all pass through here.
    // At the end, the end stays.
    function lineAt(element: HTMLElement, place: Place): boolean {
        const row =
            place.line === ''
                ? null
                : element.querySelector<HTMLElement>(`[data-line="${CSS.escape(place.line)}"]`)
        if (row === null) return false
        element.scrollTop +=
            row.getBoundingClientRect().top - element.getBoundingClientRect().top - place.top
        return true
    }
    useLayoutEffect(() => {
        const element = scroller.current
        if (element === null || jumping.current) return
        if (fromEnd.current === 0 && known?.hasNewer !== true) {
            const end = element.scrollHeight - element.clientHeight
            if (element.scrollTop !== end) element.scrollTop = end
            return
        }
        const place = readingPlaces.get(dot.id)
        if (place !== undefined) lineAt(element, place)
    })

    /** Where it was last: at the end, only moving up is leaving it. */
    const lastTop = useRef(0)
    // The width changes when a page opens beside, and the frame is drawn again with another page:
    // the line the person was reading stays where it was, and its height is measured again.
    const width = useRef(0)
    function keepPlace(element: HTMLElement) {
        const place = readingPlaces.get(dot.id)
        if (!place || fromEnd.current === 0) return
        lineAt(element, place)
    }
    const onResize = useEffectEvent((element: HTMLElement) => {
        if (element.clientWidth === 0) return
        const resized = width.current !== 0 && width.current !== element.clientWidth
        if (element.clientHeight !== viewHeightRef.current) {
            viewHeightRef.current = element.clientHeight
            setViewHeight(element.clientHeight)
        }
        if (resized) {
            heights.current.clear()
            setHeightVersion(version => version + 1)
        }
        if (measureRows(element)) setHeightVersion(version => version + 1)
        if (fromEnd.current === 0 && !jumping.current && known?.hasNewer !== true)
            element.scrollTop = element.scrollHeight
        else keepPlace(element)
        if (resized) syncViewTop(element)
        width.current = element.clientWidth
    })
    // At the end, it stays there: a new line, an answer being written, a picture that loads.
    const content = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const element = scroller.current
        if (element === null || content.current === null) return
        const observer = new ResizeObserver(() => onResize(element))
        observer.observe(content.current)
        observer.observe(element)
        return () => observer.disconnect()
    }, [])

    // The past is read as the person goes up; what they look at does not move.
    const past = useRef<HTMLDivElement>(null)
    const onPast = useEffectEvent(() => void readOlder().catch(() => {}))
    const more = known !== undefined && !known.complete
    useEffect(() => {
        const element = past.current
        if (element === null || !more) return
        const observer = new IntersectionObserver(
            entries => entries.some(entry => entry.isIntersecting) && onPast(),
            { root: scroller.current, rootMargin: '600px 0px 0px' }
        )
        observer.observe(element)
        return () => observer.disconnect()
    }, [more, known?.lines[0]?.id])

    // And the newest is read as the person goes down from a page they jumped to.
    const future = useRef<HTMLDivElement>(null)
    const onFuture = useEffectEvent(() => void readNewer().catch(() => {}))
    const hasNewer = known?.hasNewer === true
    useEffect(() => {
        const element = future.current
        if (element === null || !hasNewer) return
        const observer = new IntersectionObserver(
            entries => entries.some(entry => entry.isIntersecting) && onFuture(),
            { root: scroller.current, rootMargin: '0px 0px 600px' }
        )
        observer.observe(element)
        return () => observer.disconnect()
    }, [hasNewer, known?.lines.at(-1)?.id])

    // A selection over several lines keeps those lines drawn while it stands,
    // so the window cannot take the text being selected away.
    useEffect(() => {
        function lineOf(node: Node | null): number | undefined {
            const element = node instanceof HTMLElement ? node : (node?.parentElement ?? null)
            const row = element?.closest<HTMLElement>('[data-line]')
            const id = row === null || row === undefined ? NaN : Number(row.dataset.line)
            return Number.isSafeInteger(id) && id > 0 ? id : undefined
        }
        function onSelection() {
            const selection = document.getSelection()
            const root = scroller.current
            if (selection === null || root === null) return
            let next: readonly [number, number] | null = null
            if (!selection.isCollapsed) {
                const from = lineOf(selection.anchorNode)
                const to = lineOf(selection.focusNode)
                const inside = (id: number | undefined) =>
                    id !== undefined && root.querySelector(`[data-line="${id}"]`) !== null
                const first = inside(from) ? from : inside(to) ? to : undefined
                const second = inside(to) ? to : inside(from) ? from : undefined
                if (first !== undefined && second !== undefined)
                    next = [Math.min(first, second), Math.max(first, second)]
            }
            const kept = selectionKept.current
            if (kept?.[0] === next?.[0] && kept?.[1] === next?.[1]) return
            selectionKept.current = next
            setSelectionLines(next)
        }
        document.addEventListener('selectionchange', onSelection)
        return () => document.removeEventListener('selectionchange', onSelection)
    }, [])

    // What is on screen is read.
    const newest = last?.id
    const unread = dot.unread !== null
    useEffect(() => {
        if (!visible || !unread || newest === undefined) return
        const read = () => {
            if (document.visibilityState !== 'visible') return
            void dotRequest(`${address}/read`, { method: 'POST', body: { lineId: newest } })
                .then(() => client.invalidateQueries({ queryKey: dotsKey }))
                .catch(() => {})
        }
        read()
        document.addEventListener('visibilitychange', read)
        return () => document.removeEventListener('visibilitychange', read)
    }, [visible, unread, newest, address, client])

    /** Once the line is drawn, center it and give it the focus, or read on from it. */
    async function bringToView(id: number, how: Reach = 'focus'): Promise<boolean> {
        for (let tries = 0; tries < 12; tries++) {
            const element = scroller.current?.querySelector<HTMLElement>(`[data-line="${id}"]`)
            if (element !== null && element !== undefined) {
                element.scrollIntoView({ block: how === 'top' ? 'start' : 'center' })
                // Its day, or the mark of what is new, stays visible over it.
                if (how === 'top') scroller.current!.scrollTop -= 46
                if (how === 'focus') element.focus({ preventScroll: true })
                return true
            }
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 30)))
        }
        return false
    }

    /** Goes to a line already read, placing the window on it first. */
    async function goToLine(id: number, how: Reach = 'focus'): Promise<boolean> {
        jumping.current = true
        setAround(id)
        try {
            return await bringToView(id, how)
        } finally {
            jumping.current = false
            setAround(undefined)
            const element = scroller.current
            if (element !== null) syncViewTop(element)
        }
    }

    /**
     * Goes to a line found by searching what is read, then the past, then towards
     * the newest: a card answered long ago is reached whichever way it lies.
     */
    async function show(find: (conversation: DotConversation) => number | undefined) {
        const loadedId = () => {
            const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
            return current === undefined ? undefined : find(current)
        }
        jumping.current = true
        try {
            let id = loadedId()
            if (id !== undefined) {
                setAround(id)
                return await bringToView(id)
            }
            for (;;) {
                const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
                if (current === undefined || current.complete) break
                if (!(await readOlder().catch(() => false))) break
                id = loadedId()
                if (id !== undefined) {
                    setAround(id)
                    return await bringToView(id)
                }
            }
            for (;;) {
                const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
                if (current === undefined || current.hasNewer !== true) break
                if (!(await readNewer().catch(() => false))) break
                id = loadedId()
                if (id !== undefined) {
                    setAround(id)
                    return await bringToView(id)
                }
            }
            return false
        } finally {
            jumping.current = false
            setAround(undefined)
            const element = scroller.current
            if (element !== null) syncViewTop(element)
        }
    }

    /**
     * Goes to a line wherever it is, reading the page that holds it directly. From there the
     * past and the newest are read page by page, as the person goes. False when it was erased.
     */
    async function reach(id: number, how: Reach): Promise<boolean> {
        const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
        const isHere = current?.lines.some(line => line.id === id) === true
        if (!isHere) jumping.current = true
        const all = isHere ? current.lines : (await jumpToLine(id))?.lines
        // A step nobody sees, or a line that was erased: its neighbor is shown.
        const seen = shownLines(all ?? [])
        const near =
            seen.find(line => line.id === id) ?? seen.find(line => line.id > id) ?? seen.at(-1)
        if (near === undefined) {
            jumping.current = false
            return all === undefined
        }
        await goToLine(near.id, how)
        return all!.some(line => line.id === id)
    }

    const reached = useRef<number | undefined>(undefined)
    const onTarget = useEffectEvent((id: number) => {
        void reach(id, 'focus').then(isThere => setGone(!isThere))
    })
    const loaded = known !== undefined
    useEffect(() => {
        if (target === undefined || !loaded || reached.current === target) return
        reached.current = target
        onTarget(target)
    }, [target, loaded])

    /** Goes to the first line said from the start of a day on. */
    async function goToDay(at: number) {
        const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
        const loaded = current?.lines ?? []
        const from = (all: readonly DotLine[]) =>
            shownLines(all).find(line => line.saidAt >= at) ?? shownLines(all).at(-1)
        const read =
            current !== undefined &&
            ((loaded[0]?.saidAt ?? Infinity) < at || current.complete) &&
            ((loaded.at(-1)?.saidAt ?? 0) >= at || current.hasNewer !== true)
        let line = read ? from(loaded) : undefined
        if (!read) {
            jumping.current = true
            const page = await jumpToLine({ at })
            line = page === null ? undefined : from(page.lines)
        }
        if (line === undefined) {
            jumping.current = false
            return
        }
        // Nothing to say that a line is missing: a day without a word leads to the next one.
        await goToLine(line.id, 'top')
    }

    // Coming back after a while, they read on from the first line they did not see. When all of it
    // fits on the screen, the end shows too.
    const resumed = useRef(target !== undefined || unreadFrom === undefined)
    const onResume = useEffectEvent((id: number) => {
        void (async () => {
            if (!shown.some(line => line.id >= id && line.id !== shown[0]?.id)) return
            if ((shown[0]?.id ?? Infinity) > id) {
                jumping.current = true
                if ((await jumpToLine(id)) === null) {
                    jumping.current = false
                    return
                }
            }
            await goToLine(id, 'top')
        })()
    })
    useEffect(() => {
        if (resumed.current || !loaded || unreadFrom === undefined) return
        resumed.current = true
        onResume(unreadFrom)
    }, [loaded, unreadFrom])

    // Ctrl+F opens this bar: the browser only sees the lines that are drawn. Pressed again in the
    // field, it is left to the browser.
    const section = useRef<HTMLElement>(null)
    const beforeFind = useRef<Element | null>(null)
    function openFind() {
        if (finding) {
            findField.current?.focus()
            findField.current?.select()
            return
        }
        beforeFind.current = document.activeElement
        setFinding(true)
    }
    function closeFind() {
        setFinding(false)
        setFind(nothingFound)
        const before = beforeFind.current
        if (before instanceof HTMLElement && before.isConnected && before !== document.body)
            before.focus({ preventScroll: true })
        else scroller.current?.focus({ preventScroll: true })
    }
    const onFindKey = useEffectEvent((event: KeyboardEvent) => {
        // The letter stays under the same finger where the keyboard writes another script.
        const isF =
            event.key.toLowerCase() === 'f' ||
            (event.code === 'KeyF' && !/^[a-z]$/iu.test(event.key))
        if (!isF || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
        const at = document.activeElement
        if (!visible || event.defaultPrevented || at === findField.current) return
        // In a dialog, or in the page beside the conversation, it is about what is there.
        if (at?.closest('[role="dialog"]')) return
        if (
            split &&
            at?.closest('main, [data-slot="sidebar-inset"]') &&
            !section.current?.contains(at)
        )
            return
        event.preventDefault()
        openFind()
    })
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => onFindKey(event)
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [])

    /** Comes back to the newest page from a page that was jumped to. */
    async function goToNewest() {
        jumping.current = true
        setAround(undefined)
        const ok = await goNewest().catch(() => false)
        await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 30)))
        const element = scroller.current
        if (element !== null && ok) element.scrollTop = element.scrollHeight
        fromEnd.current = 0
        jumping.current = false
        if (element !== null) syncViewTop(element)
    }

    /** Says something for them, from a button that holds the whole answer. */
    const writing = useMutation({
        mutationFn: async (text: string) => {
            await dotRequest(`${address}/messages`, {
                method: 'POST',
                body: { text, language: locale },
            })
            fromEnd.current = 0
            const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
            if (current?.hasNewer === true) await goNewest()
            else await client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
        },
    })
    const writeMore = writing.mutate
    const moreMessage = useCallback(() => writeMore(m.versions_more_message()), [locale, writeMore])

    /**
     * A card answered where it stands: its new state is read from the page that
     * holds it. Reading the newest page would not bring it, however far back
     * the person is.
     */
    const refreshCardsOf = useCallback(
        async (cardId: string) => {
            const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
            const line = current?.lines.find(item => item.cardId === cardId)
            if (current?.hasNewer !== true || line === undefined) {
                await client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
                return
            }
            const page = await readLinesAround(dot.id, line.id).catch(() => null)
            if (page !== null)
                client.setQueryData<DotConversation>(dotLinesKey(dot.id), existing =>
                    existing === undefined
                        ? existing
                        : {
                              ...existing,
                              cards: new Map([
                                  ...existing.cards,
                                  ...page.cards.map(card => [card.id, card] as const),
                              ]),
                          }
                )
            else await client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
        },
        [client, dot.id]
    )

    const answerCard = useCallback(
        async (cardId: string, value: DotCardAnswer): Promise<string | null> => {
            try {
                await dotRequest(`${address}/cards/${encodeURIComponent(cardId)}`, {
                    method: 'POST',
                    body: value,
                })
                return null
            } catch (error) {
                return error instanceof DotRequestError ? error.code : ''
            } finally {
                await refreshCardsOf(cardId)
                void client.invalidateQueries({ queryKey: dotsKey })
            }
        },
        [address, client, dot.id, refreshCardsOf]
    )

    /** Puts a refused draft back, and opens it. */
    const takeBackCard = useCallback(
        async (cardId: string): Promise<boolean> => {
            try {
                const draft = await dotRequest<{ projectId: string; publicationId: string }>(
                    `${address}/cards/${encodeURIComponent(cardId)}/restore`,
                    { method: 'POST' }
                )
                void workspace.openBeside(
                    assistantProjectPath(
                        draft.projectId,
                        `publications/${encodeURIComponent(draft.publicationId)}`
                    )
                )
                return true
            } catch {
                return false
            } finally {
                await refreshCardsOf(cardId)
            }
        },
        [address, client, dot.id, refreshCardsOf, workspace]
    )

    /** Says, from a card, that everything in a source is theirs. */
    const sayOursCard = useCallback(
        async (cardId: string, sourceId: string): Promise<boolean> => {
            const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
            const card = current?.cards.get(cardId)
            if (card === undefined) return false
            try {
                await api.setProjectSourceOurs(card.projectId, sourceId, true)
                return true
            } catch {
                return false
            } finally {
                await refreshCardsOf(cardId)
            }
        },
        [client, dot.id, refreshCardsOf]
    )

    const eraseRequest = useCallback((line: DotLine) => setErasing(line), [])

    async function erase(line: DotLine) {
        const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
        const neighbour =
            current?.lines.find(item => item.id > line.id)?.id ??
            current?.lines.findLast(item => item.id < line.id)?.id
        await change.mutateAsync({ path: `/lines/${line.id}`, method: 'DELETE' })
        client.setQueryData<DotConversation>(
            dotLinesKey(dot.id),
            existing =>
                existing && {
                    ...existing,
                    lines: existing.lines.filter(({ id }) => id !== line.id),
                }
        )
        setErasing(undefined)
        // The line that held the focus is gone: its neighbour takes it, so the
        // keyboard is never left with nowhere to land.
        requestAnimationFrame(() => {
            if (document.activeElement !== document.body) return
            const row =
                (neighbour === undefined
                    ? null
                    : scroller.current?.querySelector<HTMLElement>(`[data-line="${neighbour}"]`)) ??
                scroller.current?.querySelector<HTMLElement>('[data-line]')
            row?.focus({ preventScroll: true })
        })
    }

    const onSent = useCallback(async () => {
        fromEnd.current = 0
        const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
        if (current?.hasNewer === true) await goNewest()
        else await client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
    }, [client, dot.id, goNewest])

    const waiting = shown.filter(
        line => line.cardId !== null && known?.cards.get(line.cardId)?.state === 'waiting'
    )
    const buried =
        dot.waitingCards > 0 &&
        (waiting.length === 0 || shown.indexOf(waiting.at(-1)!) < shown.length - 6)
    const seen =
        atNewest &&
        !running &&
        last?.author === 'person' &&
        last.kind === 'said' &&
        dot.seenLineId >= last.id
    const failed = atNewest && last?.notice === 'failed' && !running
    const nameOf = (projectId: string | null) =>
        projects.length > 1 ? (projects.find(({ id }) => id === projectId)?.name ?? null) : null
    const names = projects.map(({ name }) => name)
    const working =
        live.searching && names.length > 0
            ? m.source_searching_label({ project: formatList(names, locale) })
            : dot.working?.kind === 'first'
              ? dot.projects === 'all' || names.length !== 1
                  ? m.dot_reading_all_label({ name: dot.name })
                  : m.dot_reading_label({ name: dot.name, project: names[0]! })
              : dot.working?.kind === 'wake' || dot.working?.kind === 'event'
                ? m.dot_working_alone_label({ name: dot.name })
                : m.dot_working_label({ name: dot.name })

    // The drawn lines: the window around the screen, a line holding the focus,
    // and the lines a selection stands over. Everything else is a spacer.
    const newDays = useMemo(
        () =>
            shown.map(
                (line, index) =>
                    index === 0 || dayOf(shown[index - 1]!.saidAt) !== dayOf(line.saidAt)
            ),
        [shown]
    )
    const unitHeights = useMemo(
        () =>
            shown.map(
                (line, index) =>
                    heights.current.get(line.id) ?? estimateLineHeight(line, newDays[index]!)
            ),
        // heightVersion stands for the measured heights, which live in a ref.
        [shown, newDays, heightVersion]
    )
    const offsets = useMemo(() => prefixOffsets(unitHeights), [unitHeights])
    const aroundIndex = around === undefined ? -1 : shown.findIndex(line => line.id === around)
    const anchorIndex = anchorId === null ? -1 : shown.findIndex(line => line.id === anchorId)
    const viewport = Math.max(viewHeight, 600)
    const totalHeight = shown.length === 0 ? 0 : offsets.at(-1)! + unitHeights.at(-1)!
    const mainRange: LineRange =
        aroundIndex >= 0
            ? windowRange(
                  offsets,
                  unitHeights,
                  Math.max(0, offsets[aroundIndex]! + unitHeights[aroundIndex]! / 2 - viewport / 2),
                  viewport,
                  overscanFor(viewport)
              )
            : anchorIndex >= 0
              ? windowRange(
                    offsets,
                    unitHeights,
                    offsets[anchorIndex]!,
                    viewport,
                    overscanFor(viewport)
                )
              : windowRange(
                    offsets,
                    unitHeights,
                    fromEnd.current === 0 ? Math.max(0, totalHeight - viewport) : viewTop,
                    viewport,
                    overscanFor(viewport)
                )
    const extraRanges: LineRange[] = []
    if (focusLine !== null) {
        const index = shown.findIndex(line => line.id === focusLine)
        if (index >= 0) extraRanges.push({ start: index, end: index + 1 })
    }
    if (selectionLines !== null) {
        const from = shown.findIndex(line => line.id === selectionLines[0])
        const to = shown.findIndex(line => line.id === selectionLines[1])
        if (from >= 0 && to >= 0) {
            const start = Math.min(from, to)
            const end = Math.max(from, to) + 1
            // A selection over a few lines keeps them all; over hundreds, its ends.
            if (end - start <= 200) extraRanges.push({ start, end })
            else extraRanges.push({ start, end: start + 1 }, { start: end - 1, end })
        }
    }
    const drawnRanges = mergeRanges([mainRange, ...extraRanges])
    useLayoutEffect(() => {
        aroundRef.current = around
        offsetsRef.current = offsets
        heightsListRef.current = unitHeights
        shownRef.current = shown
        renderedRange.current = mainRange
        // A jump lands on its line before anything is painted, not at whatever
        // scroll position the page it replaces had left behind.
        const element = scroller.current
        if (element === null) return
        if (jumping.current && aroundIndex >= 0) {
            element.scrollTop = Math.max(
                0,
                offsets[aroundIndex]! - element.clientHeight / 2 + unitHeights[aroundIndex]! / 2
            )
            return
        }
        // An instant jump (Home, the scroll bar) can land where no line was
        // drawn, so no place was recorded there. The window's own anchor line
        // stands in until a real place can be read from the screen.
        if (jumping.current || fromEnd.current === 0 || anchorIndex < 0) return
        const stored = readingPlaces.get(dot.id)
        if (
            stored?.line &&
            element.querySelector(`[data-line="${CSS.escape(stored.line)}"]`) !== null
        )
            return
        const row = element.querySelector<HTMLElement>(`[data-line="${anchorId}"]`)
        if (row === null) return
        const expected = offsets[anchorIndex]! - element.scrollTop + (more ? 44 : 0) + 8
        element.scrollTop +=
            row.getBoundingClientRect().top - element.getBoundingClientRect().top - expected
        const fresh = placeIn(element, fromEnd.current)
        if (fresh.line !== '') readingPlaces.set(dot.id, fresh)
    })

    return (
        <section
            ref={section}
            aria-label={dot.name}
            data-assistant-docked="true"
            className="group/panel flex h-full min-h-0 min-w-0 flex-col bg-surface-background">
            <header className="flex items-center gap-2 px-3 py-2.5 sm:px-5">
                <Link
                    to="/dashboard/bots/$dotId/about"
                    params={{ dotId: dot.id }}
                    className="flex min-w-0 items-center gap-2.5 rounded-md p-1 outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
                    <FaceOf dot={{ ...dot, working: running ? {} : null }} className="size-7" />
                    <h1 className="max-w-[60%] shrink-0 truncate text-base font-semibold">
                        <bdi>{dot.name}</bdi>
                    </h1>
                    <span className="min-w-0 truncate text-[13px] text-muted-foreground">
                        {dot.state === 'paused' ? (
                            m.dot_state_paused_label()
                        ) : (
                            <bdi>
                                {dot.projects === 'all'
                                    ? m.dot_projects_all_label()
                                    : formatList(names, locale)}
                            </bdi>
                        )}
                    </span>
                    <span className="sr-only">{m.dot_page_label({ name: dot.name })}</span>
                </Link>
                <IconButton
                    label={m.dot_find_label()}
                    shortcut={`${getModifierKey()} F`}
                    variant="ghost"
                    size="icon"
                    aria-expanded={finding}
                    className="ms-auto"
                    onClick={openFind}>
                    <MagnifierIcon aria-hidden="true" />
                </IconButton>
                {watches ? (
                    <IconButton
                        label={m.assistant_browser_title()}
                        variant={workspace.browserOpen ? 'secondary' : 'ghost'}
                        size="icon"
                        aria-pressed={workspace.browserOpen}
                        className="relative"
                        onClick={() =>
                            workspace.browserOpen
                                ? workspace.closeBrowser()
                                : workspace.openBrowser('person')
                        }>
                        <GlobalIcon aria-hidden="true" />
                        {browses && !workspace.browserOpen ? (
                            <span
                                aria-hidden="true"
                                className="pointer-events-none absolute end-1.5 top-1.5 size-1.5 rounded-full bg-primary"
                            />
                        ) : null}
                    </IconButton>
                ) : null}
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <IconButton
                                label={m.dot_menu_label({ name: dot.name })}
                                variant="ghost"
                                size="icon">
                                <MenuDotsIcon aria-hidden="true" />
                            </IconButton>
                        }
                    />
                    <DropdownMenuContent align="end">
                        <DropdownMenuItem
                            onClick={() =>
                                void navigate({
                                    to: '/dashboard/bots/$dotId/about',
                                    params: { dotId: dot.id },
                                })
                            }>
                            {m.dot_page_label({ name: dot.name })}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            onClick={() =>
                                change.mutate({
                                    path: dot.state === 'paused' ? '/resume' : '/pause',
                                    method: 'POST',
                                })
                            }>
                            {dot.state === 'paused' ? m.dot_resume_button() : m.dot_pause_button()}
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={() => setRemoving(true)}>
                            {m.dot_remove_button({ name: dot.name })}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
                {split ? <AssistantPaneControls onCollapse={() => {}} /> : null}
            </header>
            {finding ? (
                <div className="relative z-10">
                    <DotFindBar
                        dotId={dot.id}
                        since={dot.createdAt}
                        field={findField}
                        readingAt={() => {
                            const line = readingPlaces.get(dot.id)?.line
                            return (
                                shown.find(item => String(item.id) === line)?.saidAt ??
                                last?.saidAt ??
                                Date.now()
                            )
                        }}
                        onFind={setFind}
                        onGo={id => reach(id, 'center')}
                        onDay={day => void goToDay(day)}
                        onClose={closeFind}
                    />
                </div>
            ) : null}
            <div
                ref={scroller}
                tabIndex={-1}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none"
                onFocusCapture={event => {
                    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-line]')
                    const id = row === null ? NaN : Number(row.dataset.line)
                    if (Number.isSafeInteger(id) && id > 0)
                        setFocusLine(current => (current === id ? current : id))
                }}
                onBlurCapture={event => {
                    const next = event.relatedTarget
                    if (next instanceof Node && scroller.current?.contains(next)) return
                    setFocusLine(null)
                }}
                onScroll={({ currentTarget: element }) => {
                    if (element.clientWidth === 0 || element.clientWidth !== width.current) return
                    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
                    const wentUp = element.scrollTop < lastTop.current - 1
                    lastTop.current = element.scrollTop
                    // A picture made the conversation longer before this was told: still at the end.
                    if (
                        fromEnd.current === 0 &&
                        !wentUp &&
                        distance >= 24 &&
                        known?.hasNewer !== true
                    ) {
                        element.scrollTop = element.scrollHeight
                        updateWindow(element)
                        return
                    }
                    fromEnd.current = distance < 24 ? 0 : distance
                    setAway(distance > 600)
                    const place = placeIn(element, fromEnd.current)
                    if (place.line !== '') readingPlaces.set(dot.id, place)
                    updateWindow(element)
                }}>
                <div
                    ref={content}
                    className={
                        'mx-auto flex min-h-full max-w-[46rem] flex-col px-4 pt-2 sm:px-6 ' +
                        // The way back to a card floats above the field: it covers no line.
                        (buried ? 'pb-16' : 'pb-8')
                    }>
                    {more ? (
                        <div ref={past} role="status" className="py-3 text-center">
                            <span className="text-[13px] text-muted-foreground">
                                {m.common_loading()}
                            </span>
                        </div>
                    ) : null}
                    {lines.isError && known === undefined ? (
                        <div role="alert" className="m-auto flex flex-col items-center gap-3">
                            <p className="text-sm">{m.common_list_error_message()}</p>
                            <Button variant="secondary" onClick={() => void lines.refetch()}>
                                {m.common_retry()}
                            </Button>
                        </div>
                    ) : null}
                    {known !== undefined && shown.length === 0 ? (
                        <div
                            role="status"
                            className="m-auto flex flex-col items-center gap-5 text-center">
                            <FaceOf
                                dot={{ ...dot, working: running ? {} : null }}
                                className="size-24"
                            />
                            <p className="text-muted-foreground">
                                {live.partial !== '' ? null : running ? working : dot.name}
                            </p>
                        </div>
                    ) : null}
                    <div role="log" aria-label={dot.name}>
                        <ol className="flex flex-col gap-3">
                            {(() => {
                                const blocks: ReactNode[] = []
                                let cursor = 0
                                const spacer = (from: number, to: number, key: string) => {
                                    const height =
                                        offsets[to - 1]! +
                                        unitHeights[to - 1]! -
                                        offsets[from]! -
                                        lineGapPx
                                    blocks.push(
                                        <li
                                            key={key}
                                            aria-hidden="true"
                                            style={{ height: Math.max(0, height) }}
                                        />
                                    )
                                }
                                for (const range of drawnRanges) {
                                    if (range.start > cursor)
                                        spacer(cursor, range.start, `up-${range.start}`)
                                    for (let index = range.start; index < range.end; index++) {
                                        const line = shown[index]!
                                        const before = shown[index - 1]
                                        const newDay = newDays[index]!
                                        blocks.push(
                                            <Fragment key={line.id}>
                                                {newDay ? (
                                                    <li
                                                        data-day={dayOf(line.saidAt)}
                                                        className="pt-3 text-[13px] font-medium text-muted-foreground first:pt-0">
                                                        <time dateTime={dayOf(line.saidAt)}>
                                                            {dayLabel(line.saidAt, locale)}
                                                        </time>
                                                    </li>
                                                ) : null}
                                                {line.id === unreadLine ? (
                                                    <li
                                                        role="separator"
                                                        className="flex items-center gap-3 text-[13px] font-medium text-primary before:h-px before:flex-1 before:bg-primary/40 after:h-px after:flex-1 after:bg-primary/40">
                                                        {m.dot_unread_label()}
                                                    </li>
                                                ) : null}
                                                <LineRow
                                                    line={line}
                                                    dot={dot}
                                                    cause={
                                                        line.cause !== null &&
                                                        (newDay ||
                                                            !sameCause(
                                                                line.cause,
                                                                before?.cause ?? null
                                                            ))
                                                            ? line.cause
                                                            : null
                                                    }
                                                    place={places.of(index)}
                                                    silent={!running && wentSilent(shown, index)}
                                                    projectName={nameOf(
                                                        line.block && 'projectId' in line.block
                                                            ? (line.block.projectId ??
                                                                  line.projectId)
                                                            : line.projectId
                                                    )}
                                                    card={
                                                        line.cardId !== null && line.kind === 'card'
                                                            ? known?.cards.get(line.cardId)
                                                            : undefined
                                                    }
                                                    cardProjectName={nameOf(line.projectId)}
                                                    cardActionsEnabled={
                                                        !running && !writing.isPending
                                                    }
                                                    seePage={watches}
                                                    onAnswer={answerCard}
                                                    onTakeBack={takeBackCard}
                                                    onOurs={sayOursCard}
                                                    onMore={moreMessage}
                                                    onErase={eraseRequest}
                                                />
                                            </Fragment>
                                        )
                                    }
                                    cursor = range.end
                                }
                                if (cursor < shown.length) spacer(cursor, shown.length, 'down-end')
                                return blocks
                            })()}
                            {live.partial === '' ? null : (
                                <li className="max-w-[34rem]">
                                    <AssistantMarkdown
                                        text={displayAssistantReferences(live.partial)}
                                    />
                                </li>
                            )}
                        </ol>
                    </div>
                    {hasNewer ? <div ref={future} aria-hidden="true" /> : null}
                    {running && live.partial === '' && shown.length > 0 ? (
                        <p
                            role="status"
                            className="mt-3 flex items-center gap-2 text-[13px] text-muted-foreground">
                            <FaceOf dot={{ ...dot, working: {} }} />
                            {browses ? m.dot_browsing_label({ name: dot.name }) : working}
                            {browses && watches && !workspace.browserOpen ? (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => workspace.openBrowser('person')}>
                                    {m.browser_show()}
                                </Button>
                            ) : null}
                        </p>
                    ) : null}
                    {places.last === null || running || !atNewest ? null : (
                        <VersionsLeftAnswers
                            projectId={places.last.projectId}
                            versionsId={places.last.versionsId}
                            moved={lines.dataUpdatedAt}
                            disabled={writing.isPending}
                            onAnswer={text => writing.mutate(text)}
                        />
                    )}
                    {seen && !last.kept ? (
                        <p
                            className="mt-1.5 flex items-center gap-1.5 self-end text-xs text-muted-foreground"
                            role="status">
                            <FaceOf dot={{ ...dot, working: null }} className="size-4" />
                            {m.dot_seen_label({ name: dot.name })}
                        </p>
                    ) : null}
                    {failed && last.text !== '' ? (
                        <Button
                            className="mt-2 self-start"
                            variant="secondary"
                            disabled={change.isPending}
                            onClick={() => change.mutate({ path: '/retry', method: 'POST' })}>
                            {m.common_retry()}
                        </Button>
                    ) : null}
                </div>
            </div>
            <div className="relative">
                {/* What goes on under the field fades: a line cut in half reads as a mistake. */}
                <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-full h-5 bg-linear-to-t from-surface-background to-transparent"
                />
                {away || buried ? (
                    <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-center gap-2 pb-2 [&>*]:pointer-events-auto">
                        {buried ? (
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                    void show(
                                        ({ lines: all, cards }) =>
                                            all.findLast(
                                                item =>
                                                    item.kind === 'card' &&
                                                    item.cardId !== null &&
                                                    cards.get(item.cardId)?.state === 'waiting'
                                            )?.id
                                    )
                                }>
                                {m.dot_card_jump_button()}
                            </Button>
                        ) : null}
                        {away ? (
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                    if (hasNewer) void goToNewest()
                                    else {
                                        const element = scroller.current
                                        if (element) element.scrollTop = element.scrollHeight
                                    }
                                }}>
                                {m.dot_newest_button()}
                            </Button>
                        ) : null}
                    </div>
                ) : null}
                <DotNotice
                    dot={dot}
                    stopped={stopped}
                    offline={!online || !connected}
                    closed={projects.length === 0 && dot.projects !== 'all'}
                    gone={gone}
                    onResume={() => change.mutate({ path: '/resume', method: 'POST' })}
                />
                <DotComposer
                    dot={dot}
                    projectId={project?.id ?? null}
                    running={running}
                    onSent={onSent}
                />
            </div>
            <RemoveDot dot={dot} open={removing} onClose={() => setRemoving(false)} />
            <Dialog
                open={erasing !== undefined}
                onOpenChange={open => !open && setErasing(undefined)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.dot_erase_title()}</DialogTitle>
                        <DialogDescription>
                            {m.dot_erase_description({ name: dot.name })}
                        </DialogDescription>
                    </DialogHeader>
                    {change.isError ? (
                        <p role="alert" className="text-sm text-destructive-foreground">
                            {m.dot_save_failed_label()}
                        </p>
                    ) : null}
                    <DialogFooter>
                        <DialogClose render={<Button variant="ghost" />}>
                            {m.common_cancel()}
                        </DialogClose>
                        <Button
                            variant="destructive"
                            disabled={change.isPending}
                            onClick={() => {
                                if (erasing !== undefined) void erase(erasing).catch(() => {})
                            }}>
                            {m.common_clear()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </section>
    )
}

/** One line above the field when something keeps the dot from being itself, with what to do. */
function DotNotice({
    dot,
    stopped,
    offline,
    closed,
    gone,
    onResume,
}: {
    readonly dot: Dot
    readonly stopped: boolean
    readonly offline: boolean
    readonly closed: boolean
    readonly gone: boolean
    readonly onResume: () => void
}) {
    const { name } = dot
    const notice: readonly [string, ReactNode?] | undefined = offline
        ? [m.dot_offline_message({ name })]
        : closed
          ? [
                m.dot_closed_message({ name }),
                <Link
                    key="choose"
                    to="/dashboard/bots/$dotId/about"
                    params={{ dotId: dot.id }}
                    className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
                    {m.dot_closed_button()}
                </Link>,
            ]
          : dot.state === 'paused'
            ? [
                  m.dot_paused_message({ name }),
                  <Button key="resume" variant="secondary" size="sm" onClick={onResume}>
                      {m.dot_resume_button()}
                  </Button>,
              ]
            : gone
              ? [m.dot_gone_message()]
              : stopped
                ? [m.dot_stopped_message({ name })]
                : dot.learning && !dot.learns
                  ? [m.dot_memory_off_message({ name })]
                  : undefined
    if (notice === undefined) return null
    const [text, action] = notice
    return (
        <div
            role="status"
            className="mx-auto flex max-w-[46rem] items-center justify-between gap-3 px-4 pb-2 text-[13px] text-muted-foreground sm:px-7">
            <span className="min-w-0">{text}</span>
            {action}
        </div>
    )
}

const LineRow = memo(function LineRow({
    line,
    dot,
    cause,
    silent,
    projectName,
    place: blockPlace,
    card,
    cardProjectName,
    cardActionsEnabled,
    seePage,
    onAnswer,
    onTakeBack,
    onOurs,
    onMore,
    onErase,
}: {
    readonly line: DotLine
    readonly place: BlockPlace
    readonly dot: Dot
    readonly cause: DotLine['cause']
    /** A message of the person that got no word back. */
    readonly silent: boolean
    /** Named when the bot takes care of several projects. */
    readonly projectName: string | null
    readonly card: DotCard | undefined
    readonly cardProjectName: string | null
    readonly cardActionsEnabled: boolean
    readonly seePage: boolean
    readonly onAnswer: (cardId: string, value: DotCardAnswer) => Promise<string | null>
    readonly onTakeBack: (cardId: string) => Promise<boolean>
    readonly onOurs: (cardId: string, sourceId: string) => Promise<boolean>
    readonly onMore: () => void
    readonly onErase: (line: DotLine) => void
}) {
    const { locale } = useLanguage()
    const workspace = useAssistantWorkspace()
    const place = { 'data-line': line.id, tabIndex: -1 }
    const time = formatViewerDateTime(line.saidAt, locale)
    if (line.block)
        return (
            <li
                {...place}
                className={
                    'w-full rounded-md outline-none ' +
                    // Versions stand side by side when there is room.
                    (['versions', 'method'].includes(line.block.kind) ? '' : 'max-w-[30rem]')
                }>
                {projectName === null || line.block.kind === 'bot' ? null : (
                    <p className="mb-1.5 truncate text-[13px] text-muted-foreground">
                        <bdi>{projectName}</bdi>
                    </p>
                )}
                <AssistantBlockView
                    block={line.block}
                    disabled
                    onChoose={() => {}}
                    place={blockPlace}
                />
            </li>
        )
    if (line.kind === 'did')
        return (
            <li {...place} className="text-[13px] text-muted-foreground outline-none">
                {assistantActionLabel(line.text)}
                {line.about ? (
                    <>
                        {': '}
                        <bdi>{line.about}</bdi>
                    </>
                ) : null}
            </li>
        )
    if (line.kind === 'notice')
        return (
            <li {...place} className="max-w-[34rem] text-sm text-muted-foreground outline-none">
                {line.text}
            </li>
        )
    if (line.kind === 'card')
        return (
            <li {...place} className="flex flex-col gap-2 rounded-md outline-none">
                {cause === null ? null : <Cause cause={cause} saidAt={line.saidAt} />}
                {card === undefined ? null : (
                    <DotCardView
                        card={card}
                        dot={dot}
                        projectName={cardProjectName}
                        onAnswer={value => onAnswer(card.id, value)}
                        onTakeBack={() => onTakeBack(card.id)}
                        onMore={cardActionsEnabled ? onMore : undefined}
                        onOurs={sourceId => onOurs(card.id, sourceId)}
                        onSeePage={seePage ? () => workspace.openBrowser('person') : undefined}
                    />
                )}
            </li>
        )
    const mine = line.author === 'person'
    const text = displayAssistantReferences(line.text)
    return (
        <li
            {...place}
            className={
                'group/line flex flex-col gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                (mine ? 'items-end' : 'items-start')
            }>
            {cause === null ? null : <Cause cause={cause} saidAt={line.saidAt} />}
            <div className={'flex max-w-full ' + (mine ? 'ps-8' : 'pe-2')}>
                <span className="sr-only">{mine ? time : `${dot.name}, ${time}`}</span>
                <div className="min-w-0 max-w-[34rem]">
                    {mine ? (
                        <AssistantUserMessage text={line.text} />
                    ) : (
                        <AssistantMarkdown text={text} pages={line.pages} />
                    )}
                </div>
            </div>
            {line.pages === undefined ? null : <SourcePagesLine pages={line.pages} />}
            {silent && line.kept ? (
                <Link
                    to="/dashboard/bots/$dotId/about"
                    params={{ dotId: dot.id }}
                    hash="memory"
                    className="flex max-w-[30rem] items-start gap-1.5 rounded-sm text-[13px] text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                    <BookmarkIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    <span dir="auto" className="line-clamp-3 min-w-0 break-words">
                        {m.dot_kept_label({ what: line.kept.join(' ') })}
                    </span>
                </Link>
            ) : null}
            {/* Its place is kept: nothing moves when the pointer comes, or when a finger touches it. */}
            <div
                data-line-actions
                className={
                    '-mt-1.5 -mb-1 flex h-7 items-center text-muted-foreground opacity-0 transition-opacity group-focus-within/line:opacity-100 group-hover/line:opacity-100 pointer-coarse:not-group-focus-within/line:pointer-events-none ' +
                    (mine ? '-me-1.5 flex-row-reverse' : '-ms-1.5')
                }>
                <CopyMessageButton text={text} />
                <IconButton
                    label={m.common_clear()}
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => onErase(line)}>
                    <TrashBinMinimalisticIcon aria-hidden="true" />
                </IconButton>
                <span aria-hidden="true" className="px-1.5 text-xs">
                    {time}
                </span>
            </div>
        </li>
    )
})
