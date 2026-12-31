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
import { BookmarkIcon } from '@solar-icons/react/linear/bookmark'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { GraphUpIcon } from '@solar-icons/react/linear/graph-up'
import { LetterIcon } from '@solar-icons/react/linear/letter'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { useMutation } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
    Fragment,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
} from 'react'

import { AssistantBlockView } from '@/components/assistant-block'
import { AssistantMarkdown } from '@/components/assistant-markdown'
import { AssistantUserMessage } from '@/components/assistant-message-parts'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { AssistantPaneControls } from '@/components/assistant-workspace-controls'
import { FaceOf } from '@/components/dot-face'
import { DotCardView } from '@/components/dots/dot-card'
import { DotComposer } from '@/components/dots/dot-composer'
import { RemoveDot } from '@/components/dots/dot-remove'
import { useDotConversation, useOnline } from '@/components/dots/use-dot-conversation'
import { EmptyState } from '@/components/empty-state'
import { VersionsLeftAnswers } from '@/components/post-versions'
import { SourcePagesLine } from '@/components/sources/source-pages'
import { api } from '@/lib/api'
import { assistantActionLabel } from '@/lib/assistant-action-labels'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { copyToClipboard } from '@/lib/clipboard'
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
    sameCause,
    shownLines,
    useDotChange,
    useDotsClient,
    useDots,
    wentSilent,
    type Dot,
    type DotCardAnswer,
    type DotCauseKind,
    type DotConversation,
    type DotLine,
} from '@/lib/dots'
import { createDateTimeFormatter, formatList } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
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
    card: DangerTriangleIcon,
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
        case 'card':
            return m.dot_cause_card_label()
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

interface Place {
    readonly line: string
    readonly top: number
    readonly fromEnd: number
}
/** Where the person reads in each conversation, while Studio stays open. */
const readingPlaces = new Map<string, Place>()

function placeIn(element: HTMLElement, fromEnd: number): Place {
    const edge = element.getBoundingClientRect().top
    for (const line of element.querySelectorAll<HTMLElement>('[data-line]')) {
        const { top, bottom } = line.getBoundingClientRect()
        if (bottom > edge) return { line: line.dataset.line!, top: top - edge, fromEnd }
    }
    return { line: '', top: 0, fromEnd }
}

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
    const { lines, readOlder, live, connected } = useDotConversation(dot.id)
    const online = useOnline()
    const change = useDotChange(dot.id)
    const projects = useDotProjects(dot)
    const known = lines.data
    const shown = shownLines(known?.lines ?? [])
    const places = placesOf(
        shown,
        line => ({ block: line.block, theirs: line.author === 'person' && line.kind === 'said' }),
        lines.dataUpdatedAt
    )
    const scroller = useRef<HTMLDivElement>(null)
    /** How far from the end the person reads; the end follows what arrives. */
    const fromEnd = useRef(target === undefined ? (readingPlaces.get(dot.id)?.fromEnd ?? 0) : 0)
    const [away, setAway] = useState(false)
    const [erasing, setErasing] = useState<DotLine>()
    const [gone, setGone] = useState(false)
    const [removing, setRemoving] = useState(false)
    const address = `/${encodeURIComponent(dot.id)}`
    const remembered = readDashboardScope(userId)?.projectId
    const project = projects.find(item => item.id === remembered) ?? projects[0]
    const running = live.running || dot.working !== null
    const last = known?.lines.at(-1)

    // Older lines came in above: what the person looks at stays where it is.
    const oldest = known?.lines[0]?.id
    useLayoutEffect(() => {
        const element = scroller.current
        if (element === null) return
        element.scrollTop = element.scrollHeight - element.clientHeight - fromEnd.current
    }, [oldest])
    /** Where it was last: at the end, only moving up is leaving it. */
    const lastTop = useRef(0)
    // The width changes when a page opens beside, and the frame is drawn again with another page:
    // the line the person was reading stays where it was.
    const width = useRef(0)
    function keepPlace(element: HTMLElement) {
        const place = readingPlaces.get(dot.id)
        const line =
            place && element.querySelector<HTMLElement>(`[data-line="${CSS.escape(place.line)}"]`)
        if (!place || !line || fromEnd.current === 0) return
        element.scrollTop +=
            line.getBoundingClientRect().top - element.getBoundingClientRect().top - place.top
    }
    const onResize = useEffectEvent((element: HTMLElement) => {
        if (element.clientWidth === 0) return
        if (fromEnd.current === 0) element.scrollTop = element.scrollHeight
        else if (width.current !== element.clientWidth) keepPlace(element)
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

    /** Goes to a line, reading the past until it is there; false when it no longer exists. */
    async function show(
        find: (conversation: DotConversation) => number | undefined,
        over: (conversation: DotConversation) => boolean = () => false
    ) {
        for (;;) {
            const current = client.getQueryData<DotConversation>(dotLinesKey(dot.id))
            if (current === undefined) return false
            const id = find(current)
            if (id !== undefined) {
                // Once the page that holds it is drawn.
                await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 30)))
                const element = scroller.current?.querySelector<HTMLElement>(`[data-line="${id}"]`)
                element?.scrollIntoView({ block: 'center' })
                element?.focus({ preventScroll: true })
                return element != null
            }
            if (over(current) || !(await readOlder().catch(() => false))) return false
        }
    }
    const reached = useRef<number | undefined>(undefined)
    const onTarget = useEffectEvent((id: number) => {
        void show(
            ({ lines: all }) => all.find(item => item.id === id)?.id,
            // Lines around it are here and it is not: it was erased.
            ({ lines: all }) => (all[0]?.id ?? 0) < id
        ).then(found => setGone(!found))
    })
    const loaded = known !== undefined
    useEffect(() => {
        if (target === undefined || !loaded || reached.current === target) return
        reached.current = target
        onTarget(target)
    }, [target, loaded])

    /** Says something for them, from a button that holds the whole answer. */
    const writing = useMutation({
        mutationFn: async (text: string) => {
            await dotRequest(`${address}/messages`, {
                method: 'POST',
                body: { text, language: locale },
            })
            fromEnd.current = 0
            await client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
        },
    })

    async function answer(cardId: string, value: DotCardAnswer): Promise<string | null> {
        try {
            await dotRequest(`${address}/cards/${encodeURIComponent(cardId)}`, {
                method: 'POST',
                body: value,
            })
            return null
        } catch (error) {
            return error instanceof DotRequestError ? error.code : ''
        } finally {
            await client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
            void client.invalidateQueries({ queryKey: dotsKey })
        }
    }

    /** Puts a refused draft back, and opens it. */
    async function takeBack(cardId: string): Promise<boolean> {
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
            await client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
        }
    }

    /** Says, from a card, that everything in a source is theirs. */
    async function sayOurs(cardId: string, sourceId: string): Promise<boolean> {
        const card = known?.cards.get(cardId)
        if (card === undefined) return false
        try {
            await api.setProjectSourceOurs(card.projectId, sourceId, true)
            return true
        } catch {
            return false
        } finally {
            await client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
        }
    }

    async function erase(line: DotLine) {
        await change.mutateAsync({ path: `/lines/${line.id}`, method: 'DELETE' })
        client.setQueryData<DotConversation>(
            dotLinesKey(dot.id),
            current =>
                current && { ...current, lines: current.lines.filter(({ id }) => id !== line.id) }
        )
        setErasing(undefined)
    }

    const waiting = shown.filter(
        line => line.cardId !== null && known?.cards.get(line.cardId)?.state === 'waiting'
    )
    const buried =
        dot.waitingCards > 0 &&
        (waiting.length === 0 || shown.indexOf(waiting.at(-1)!) < shown.length - 6)
    const seen =
        !running && last?.author === 'person' && last.kind === 'said' && dot.seenLineId >= last.id
    const failed = last?.notice === 'failed' && !running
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

    return (
        <section
            aria-label={dot.name}
            data-assistant-docked="true"
            className="group/panel flex h-full min-h-0 min-w-0 flex-col bg-surface-background">
            <header className="flex items-center gap-2 px-3 py-2.5 sm:px-5">
                <Link
                    to="/dashboard/bots/$dotId/about"
                    params={{ dotId: dot.id }}
                    className="flex min-w-0 items-center gap-2.5 rounded-md p-1 outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring">
                    <FaceOf dot={{ ...dot, working: running ? {} : null }} className="size-7" />
                    <h1 className="truncate text-base font-semibold">
                        <bdi>{dot.name}</bdi>
                    </h1>
                    <span className="truncate text-[13px] text-muted-foreground">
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
                {watches ? (
                    <IconButton
                        label={m.assistant_browser_title()}
                        variant={workspace.browserOpen ? 'secondary' : 'ghost'}
                        size="icon"
                        aria-pressed={workspace.browserOpen}
                        className="relative ms-auto"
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
                                className={watches ? undefined : 'ms-auto'}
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
            <div
                ref={scroller}
                tabIndex={-1}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none"
                onScroll={({ currentTarget: element }) => {
                    if (element.clientWidth === 0 || element.clientWidth !== width.current) return
                    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
                    const wentUp = element.scrollTop < lastTop.current - 1
                    lastTop.current = element.scrollTop
                    // A picture made the conversation longer before this was told: still at the end.
                    if (fromEnd.current === 0 && !wentUp && distance >= 24) {
                        element.scrollTop = element.scrollHeight
                        return
                    }
                    fromEnd.current = distance < 24 ? 0 : distance
                    setAway(distance > 600)
                    readingPlaces.set(dot.id, placeIn(element, fromEnd.current))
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
                            {shown.map((line, index) => {
                                const before = shown[index - 1]
                                const newDay =
                                    before === undefined ||
                                    dayOf(before.saidAt) !== dayOf(line.saidAt)
                                return (
                                    <Fragment key={line.id}>
                                        {newDay ? (
                                            <li className="pt-3 text-[13px] font-medium text-muted-foreground first:pt-0">
                                                <time dateTime={dayOf(line.saidAt)}>
                                                    {dayLabel(line.saidAt, locale)}
                                                </time>
                                            </li>
                                        ) : null}
                                        <LineRow
                                            line={line}
                                            dot={dot}
                                            cause={
                                                line.cause !== null &&
                                                (newDay ||
                                                    !sameCause(line.cause, before?.cause ?? null))
                                                    ? line.cause
                                                    : null
                                            }
                                            place={places.of(index)}
                                            silent={!running && wentSilent(shown, index)}
                                            projectName={nameOf(
                                                line.block && 'projectId' in line.block
                                                    ? (line.block.projectId ?? line.projectId)
                                                    : line.projectId
                                            )}
                                            onErase={() => setErasing(line)}>
                                            {line.cardId === null ||
                                            line.kind !== 'card' ||
                                            !known?.cards.has(line.cardId) ? null : (
                                                <DotCardView
                                                    card={known.cards.get(line.cardId)!}
                                                    dot={dot}
                                                    projectName={nameOf(line.projectId)}
                                                    onAnswer={value => answer(line.cardId!, value)}
                                                    onTakeBack={() => takeBack(line.cardId!)}
                                                    onMore={
                                                        running || writing.isPending
                                                            ? undefined
                                                            : () =>
                                                                  writing.mutate(
                                                                      m.versions_more_message()
                                                                  )
                                                    }
                                                    onOurs={sourceId =>
                                                        sayOurs(line.cardId!, sourceId)
                                                    }
                                                    onSeePage={
                                                        watches
                                                            ? () => workspace.openBrowser('person')
                                                            : undefined
                                                    }
                                                />
                                            )}
                                        </LineRow>
                                    </Fragment>
                                )
                            })}
                            {live.partial === '' ? null : (
                                <li className="max-w-[34rem]">
                                    <AssistantMarkdown
                                        text={displayAssistantReferences(live.partial)}
                                    />
                                </li>
                            )}
                        </ol>
                    </div>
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
                    {places.last === null || running ? null : (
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
                                    const element = scroller.current
                                    if (element) element.scrollTop = element.scrollHeight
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
                    onSent={() => {
                        fromEnd.current = 0
                        return client.invalidateQueries({ queryKey: dotLinesKey(dot.id) })
                    }}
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

function LineRow({
    line,
    dot,
    cause,
    silent,
    projectName,
    place: blockPlace,
    children,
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
    readonly children: ReactNode
    readonly onErase: () => void
}) {
    const { locale } = useLanguage()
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
                {children}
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
            <div
                className={
                    'flex max-w-full items-start gap-1 ' + (mine ? 'flex-row-reverse ps-8' : 'pe-2')
                }>
                <span className="sr-only">{mine ? time : `${dot.name}, ${time}`}</span>
                <div className="min-w-0 max-w-[34rem]">
                    {mine ? (
                        <AssistantUserMessage text={line.text} />
                    ) : (
                        <AssistantMarkdown text={text} />
                    )}
                </div>
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <IconButton
                                label={m.dot_message_menu_label()}
                                variant="ghost"
                                size="icon-xs"
                                className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-focus-within/line:opacity-100 group-hover/line:opacity-100 data-[popup-open]:opacity-100 pointer-coarse:opacity-60">
                                <MenuDotsIcon aria-hidden="true" />
                            </IconButton>
                        }
                    />
                    <DropdownMenuContent align={mine ? 'end' : 'start'}>
                        <p className="px-2 py-1 text-xs text-muted-foreground">{time}</p>
                        <DropdownMenuItem onClick={() => void copyToClipboard(text)}>
                            {m.common_copy()}
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={onErase}>
                            {m.common_clear()}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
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
        </li>
    )
}
