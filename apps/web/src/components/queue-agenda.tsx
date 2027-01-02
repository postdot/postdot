import { isLatePost } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import {
    AnimatePresence,
    exitSurfaceProps,
    m as motion,
    MotionLazy,
    SPRINGS,
    useExitWatchdog,
    useIsPresent,
    useMotionFeaturesReady,
    useMotionPrefs,
} from '@postdot/ui/motion'
import { ChatDotsIcon } from '@solar-icons/react/linear/chat-dots'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { ClipboardCheckIcon } from '@solar-icons/react/linear/clipboard-check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { ForbiddenIcon } from '@solar-icons/react/linear/forbidden'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { Link } from '@tanstack/react-router'
import {
    forwardRef,
    lazy,
    memo,
    Suspense,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react'

import {
    PublicationRecurrenceMark,
    PublicationStatus,
    SelectionCheckbox,
    formatSchedule,
    dueStateLabel,
    publicationStateLabel,
    publicationStatusTone,
    useCopyPublicationLink,
} from '@/components/dashboard-publication-parts'
import { ChannelAvatar } from '@/components/identity-visuals'
import { ManualPublishConfirmDialog } from '@/components/manual-publish-confirm-dialog'
import {
    latestClientReview,
    PublicationClientReviewMark,
} from '@/components/publication-client-review'
import type { ReviewLinkDestination } from '@/components/publication-review-link-dialog'
import { ReconnectChannelLink, useFailedForConnection } from '@/components/reconnect-channel-link'
import { StatusText, statusDotClass } from '@/components/status-text'
import { api, type Channel, type PublicationSummary } from '@/lib/api'
import {
    formatProjectDateTime,
    formatProjectDateTimeParts,
    formatProjectTime,
} from '@/lib/date-time'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { publicationIdentityLabel, shortExcerpt } from '@/lib/publication-identity'
import {
    canEditPublication,
    canRecordManualPublication,
    manualPublicationTimestamps,
    needsManualPublishConfirmation,
    showsBothManualTimes,
} from '@/lib/publication-lifecycle'
import { channelOrderOf } from '@/lib/publication-order'
import {
    agendaSections,
    confirmedChannelProgress,
    deliveredAt,
    queueRowState,
    showsConfirmProgress,
    type AgendaItem,
    type AgendaSectionId as SectionId,
    type PublicationQueueSort,
    type QueueRowState,
} from '@/lib/publication-queue'
import * as m from '@/paraglide/messages.js'

type ChannelIdentity = Pick<Channel, 'id' | 'name' | 'profileId'>

// Loaded the first time a row offers "Share for review": the dialog's form
// controls stay out of the queue's first load, which is close to its budget.
const PublicationReviewLinkDialog = lazy(() =>
    import('@/components/publication-review-link-dialog').then(module => ({
        default: module.PublicationReviewLinkDialog,
    }))
)

// What names the missing field knows every provider: it comes when somebody points at the chip.
const ReviewReason = lazy(() =>
    import('@/components/publication-review-reason').then(module => ({
        default: module.PublicationReviewReason,
    }))
)
// Same reason as the review dialog: the omission note is rare, and its text rides with it.
const QueueGifNote = lazy(() =>
    import('@/components/queue-gif-note').then(module => ({ default: module.QueueGifNote }))
)

/** A post can be shared for review while it has not gone out. */
const shareableForReview = new Set(['draft', 'planned', 'scheduled', 'ready', 'failed'])

export interface QueueAgendaActions {
    readonly onPublish?: (
        publicationId: string,
        externalUrl?: string,
        confirmed?: boolean
    ) => Promise<boolean>
    readonly onUndoPublish?: (publicationId: string) => Promise<boolean>
    readonly onRetry?: (publicationId: string) => Promise<boolean>
    /** Confirms a planned channel, promoting it to scheduled (the composer's Confirm). */
    readonly onConfirmPlanned?: (publication: PublicationSummary) => Promise<boolean>
    readonly onDeleteDraft?: (publication: PublicationSummary) => void
    readonly onDuplicateDraft?: (publicationId: string) => void
    readonly onDuplicatePost?: (postId: string) => void
    /** Offered on a post with scheduled channels: cancels all of them in one step. */
    readonly onCancelPost?: (
        postId: string,
        scheduledPublications: readonly PublicationSummary[]
    ) => void
    /** Moves the whole post to the trash (ADR-107). */
    readonly onDeletePost?: (postId: string, visible: readonly PublicationSummary[]) => void
    /** Discards the unfinished composer draft (PUB-10 row): deletes its server recovery point. */
    readonly onDiscardComposerDraft?: () => void
}

/**
 * Queue as an agenda (UX-774): the list counterpart of the calendar. Work is grouped by when
 * it happens (Today, Tomorrow, This week, Later), what needs a hand comes first and history
 * last. A row is one post (or one channel in the per-channel view): its time, title, an
 * excerpt, a thumbnail and its channels as marks with a state dot. A row has at most one
 * action in view, the one that needs doing; everything else is in its menu. Checkboxes appear
 * on hover, on focus, and for every row once something is selected.
 */
/**
 * The GIF decision the API attaches to a publication summary. The generated client type lags a
 * schema field until the next generation run, so the read is typed here.
 */
type PublicationGif = { readonly delivery?: string; readonly omittedReason?: string | null }

export function QueueAgenda({
    actions,
    browserSignedOutPublicationIds,
    channelOrder,
    channelsById,
    composerDraft,
    composerDraftSelected = false,
    duePublicationIds,
    error,
    pending,
    publications,
    readOnly,
    selectedPublicationIds,
    onToggleSelection,
    onToggleComposerDraft,
    sort,
    timeZone,
    view,
}: {
    readonly actions: QueueAgendaActions
    readonly browserSignedOutPublicationIds?: ReadonlySet<string>
    /** The project's channel order; a post's lead channel follows it within a shared slot. */
    readonly channelOrder?: ReadonlyMap<string, number>
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    /** The author's unfinished composer draft, listed with the drafts (PUB-10). */
    readonly composerDraft?: AgendaItem['composerDraft']
    readonly composerDraftSelected?: boolean
    readonly duePublicationIds: ReadonlySet<string>
    /** The page's action error, surfaced inside the manual-publish confirmation. */
    readonly error?: string | null
    readonly pending: boolean
    readonly publications: readonly PublicationSummary[]
    readonly readOnly: boolean
    readonly selectedPublicationIds: ReadonlySet<string>
    readonly onToggleSelection?: (
        publications: readonly PublicationSummary[],
        selected: boolean
    ) => void
    readonly onToggleComposerDraft?: (selected: boolean) => void
    readonly sort: PublicationQueueSort
    readonly timeZone: string
    readonly view: 'posts' | 'queue'
}) {
    const { locale } = useLanguage()
    // No exit machinery until the async domMax features arrive (see the list
    // render below): a cold chunk swaps rows instantly, and the switch
    // remounts the rows once so none is born mid-exit when the features land.
    const featuresReady = useMotionFeaturesReady()
    // The ready flip swaps the rows' parent for AnimatePresence (see the list
    // render), which remounts every row once. A keyboard user already
    // tabbing through the rows would lose focus to <body> in that remount, so
    // remember where focus was inside the list and put it back on the
    // matching control when the flip lands. Focus that moved outside the
    // list in the meantime is never overridden.
    const agendaRef = useRef<HTMLDivElement>(null)
    const focusableControl = 'a[href], button, input, select, textarea, [tabindex]'
    const restoreFocusRef = useRef<{
        readonly rowKey: string
        readonly label: string | null
        readonly tagName: string
        readonly index: number
    } | null>(null)
    useEffect(() => {
        if (featuresReady) return
        const container = agendaRef.current
        if (container === null) return
        const capture = (event: FocusEvent) => {
            const target = event.target
            if (!(target instanceof HTMLElement) || !container.contains(target)) return
            const row = target.closest('[data-queue-row-key]')
            const rowKey = row?.getAttribute('data-queue-row-key')
            restoreFocusRef.current =
                row == null || rowKey == null
                    ? null
                    : {
                          rowKey,
                          label: target.getAttribute('aria-label'),
                          tagName: target.tagName,
                          index: Array.from(row.querySelectorAll(focusableControl)).indexOf(target),
                      }
        }
        const release = (event: FocusEvent) => {
            // Only a real move to another element outside the list clears the
            // saved focus. The ready-flip remount also fires focusout (target
            // still connected, relatedTarget null, focus falling to <body>);
            // that loss is what the restore below repairs, and a blur to
            // <body> makes no focus claim worth overriding it for.
            const next = event.relatedTarget
            if (next instanceof Node && next.isConnected && !container.contains(next)) {
                restoreFocusRef.current = null
            }
        }
        container.addEventListener('focusin', capture)
        container.addEventListener('focusout', release)
        return () => {
            container.removeEventListener('focusin', capture)
            container.removeEventListener('focusout', release)
        }
    }, [featuresReady, focusableControl])
    useEffect(() => {
        if (!featuresReady) return
        const saved = restoreFocusRef.current
        restoreFocusRef.current = null
        const active = document.activeElement
        if (saved === null || (active !== null && active !== document.body)) return
        const container = agendaRef.current
        if (container === null) return
        const row = Array.from(container.querySelectorAll('[data-queue-row-key]')).find(
            element => element.getAttribute('data-queue-row-key') === saved.rowKey
        )
        const target = row?.querySelectorAll<HTMLElement>(focusableControl)[saved.index]
        // The row may have disappeared or changed while the chunk was loading.
        // Leave focus alone if the same control is gone.
        if (target?.tagName === saved.tagName && target.getAttribute('aria-label') === saved.label)
            target.focus()
    }, [featuresReady, focusableControl])
    const sections = useMemo(
        () =>
            agendaSections(
                publications,
                view,
                sort,
                duePublicationIds,
                timeZone,
                Date.now(),
                composerDraft,
                channelOrder ?? channelOrderOf([...channelsById.values()])
            ),
        // channelsById is rebuilt from the ordered channel list, so its insertion
        // order is the fallback when the page passes no explicit order.
        [
            publications,
            view,
            sort,
            duePublicationIds,
            timeZone,
            composerDraft,
            channelOrder,
            channelsById,
        ]
    )
    const totalRows = sections.reduce((sum, section) => sum + section.items.length, 0)
    // Per-row layout projection and AnimatePresence popLayout call
    // getBoundingClientRect() on every mounted row, defeating content-visibility
    // and freezing the main thread for seconds at 1,000+ loaded rows. Keep row
    // animations on standard-sized lists and window plain rows past the cap.
    const animateRows = featuresReady && totalRows <= ANIMATED_ROW_LIMIT
    const windowed = totalRows > WINDOWED_ROW_THRESHOLD
    const [viewportWindow, setViewportWindow] = useState<{
        readonly top: number
        readonly bottom: number
    }>({ top: 0, bottom: 1800 })
    useEffect(() => {
        if (!windowed) return
        const agenda = agendaRef.current
        if (agenda === null) return
        const scroller = agenda.closest<HTMLElement>('[data-dashboard-scroll]')
        const useScroller =
            scroller !== null &&
            (getComputedStyle(scroller).overflowY === 'auto' ||
                getComputedStyle(scroller).overflowY === 'scroll')
        const scrollTarget: HTMLElement | Window = useScroller ? scroller : window
        let frame = 0
        const update = () => {
            frame = 0
            const agendaRect = agenda.getBoundingClientRect()
            const containerTop = useScroller ? scroller.getBoundingClientRect().top : 0
            const containerHeight = useScroller ? scroller.clientHeight : window.innerHeight
            const offsetTop = containerTop - agendaRect.top
            const nextTop = Math.max(0, Math.floor((offsetTop - WINDOW_OVERSCAN_PX) / 200) * 200)
            const nextBottom =
                Math.ceil((offsetTop + containerHeight + WINDOW_OVERSCAN_PX) / 200) * 200
            setViewportWindow(current =>
                current.top === nextTop && current.bottom === nextBottom
                    ? current
                    : { top: nextTop, bottom: nextBottom }
            )
        }
        const schedule = () => {
            if (frame === 0) frame = requestAnimationFrame(update)
        }
        update()
        scrollTarget.addEventListener('scroll', schedule, { passive: true })
        window.addEventListener('resize', schedule, { passive: true })
        return () => {
            if (frame !== 0) cancelAnimationFrame(frame)
            scrollTarget.removeEventListener('scroll', schedule)
            window.removeEventListener('resize', schedule)
        }
    }, [windowed, totalRows])
    const selecting = selectedPublicationIds.size > 0
    // Every row stays mounted: off-screen rows skip layout and paint through
    // content-visibility (see AgendaRow), so find-in-page, screen-reader list
    // sizes, tab order and focus all keep working at 1,000+ loaded rows.
    const renderItem = (section: (typeof sections)[number], item: AgendaItem) => (
        <AgendaRow
            key={item.key}
            animated={animateRows}
            actions={actions}
            channelsById={channelsById}
            error={error}
            timeStyle={
                clockSections.has(section.id) ? 'clock' : section.id === 'week' ? 'weekday' : 'date'
            }
            browserSignedOutPublicationIds={browserSignedOutPublicationIds}
            duePublicationIds={duePublicationIds}
            item={item}
            locale={locale}
            pending={pending}
            readOnly={readOnly}
            selected={
                item.composerDraft !== undefined
                    ? composerDraftSelected
                    : item.publications.every(publication =>
                          selectedPublicationIds.has(publication.id)
                      )
            }
            partlySelected={item.publications.some(publication =>
                selectedPublicationIds.has(publication.id)
            )}
            onToggleSelection={onToggleSelection}
            onToggleComposerDraft={onToggleComposerDraft}
            timeZone={timeZone}
            view={view}
        />
    )
    return (
        <MotionLazy>
            <TooltipProvider delay={350}>
                {/* Selection visibility rides a data attribute + group-data CSS, not a
                    per-row prop: flipping `selecting` must not re-render every row. */}
                <div
                    ref={agendaRef}
                    className="group mt-4 space-y-6"
                    data-publication-list="true"
                    data-queue-agenda
                    data-selecting={selecting ? 'true' : undefined}>
                    {(() => {
                        let cursorY = 0
                        return sections.map(section => {
                            const headingHeight = section.id === 'all' ? 0 : SECTION_HEADING_PX
                            const listHeight = section.items.length * ESTIMATED_ROW_HEIGHT_PX
                            const sectionHeight = headingHeight + listHeight + SECTION_CHROME_PX
                            const sectionTop = cursorY
                            const sectionBottom = sectionTop + sectionHeight
                            cursorY = sectionBottom + SECTION_GAP_PX

                            if (
                                windowed &&
                                (sectionBottom < viewportWindow.top ||
                                    sectionTop > viewportWindow.bottom)
                            ) {
                                return (
                                    <div
                                        key={section.id}
                                        aria-hidden="true"
                                        data-queue-section-placeholder={section.id}
                                        style={{ height: sectionHeight }}
                                    />
                                )
                            }

                            let startIndex = 0
                            let endIndex = section.items.length
                            if (windowed) {
                                const listTop = sectionTop + headingHeight
                                startIndex = Math.max(
                                    0,
                                    Math.floor(
                                        (viewportWindow.top - listTop) / ESTIMATED_ROW_HEIGHT_PX
                                    )
                                )
                                endIndex = Math.min(
                                    section.items.length,
                                    Math.ceil(
                                        (viewportWindow.bottom - listTop) / ESTIMATED_ROW_HEIGHT_PX
                                    )
                                )
                            }
                            const visibleItems =
                                startIndex === 0 && endIndex === section.items.length
                                    ? section.items
                                    : section.items.slice(startIndex, endIndex)
                            const leadingSpacer = startIndex * ESTIMATED_ROW_HEIGHT_PX
                            const trailingSpacer =
                                (section.items.length - endIndex) * ESTIMATED_ROW_HEIGHT_PX

                            return (
                                <section
                                    key={section.id}
                                    aria-labelledby={`queue-section-${section.id}`}
                                    data-queue-section={section.id}
                                    // Long lists stay fast: sections off screen skip layout and paint.
                                    className="[contain-intrinsic-size:auto_24rem] [content-visibility:auto]">
                                    {section.id === 'all' ? null : (
                                        <h2
                                            id={`queue-section-${section.id}`}
                                            data-queue-section-heading={section.id}
                                            className={cn(
                                                'mb-2 flex items-baseline gap-2 px-1 text-sm font-semibold',
                                                section.id === 'attention' && 'text-state-attention'
                                            )}>
                                            {sectionLabel(section.id)}
                                            {/* Posts, like the tab counts: one row per post however many channels it carries (verify-01). */}
                                            <span className="text-xs font-normal tabular-nums text-muted-foreground">
                                                {formatNumber(section.items.length, locale)}
                                            </span>
                                        </h2>
                                    )}
                                    <ul className="relative overflow-hidden rounded-lg border border-border bg-surface-raised p-1">
                                        {leadingSpacer > 0 ? (
                                            <li
                                                aria-hidden="true"
                                                style={{ height: leadingSpacer }}
                                            />
                                        ) : null}
                                        {/* M2: a row leaves toward the row menu at its right end and
                                            the list closes the gap under a spring; a row that returns
                                            enters from the right the way it left. initial={false}
                                            keeps a cold load still. No AnimatePresence until the
                                            async domMax features arrive: a cold chunk swaps rows
                                            instantly (the M6 chip rule), and the switch remounts
                                            the rows once, so no row is ever born mid-exit when the
                                            features land (motion 12.x upstream #4049). */}
                                        {animateRows ? (
                                            <AnimatePresence initial={false} mode="popLayout">
                                                {visibleItems.map(item =>
                                                    renderItem(section, item)
                                                )}
                                            </AnimatePresence>
                                        ) : (
                                            visibleItems.map(item => renderItem(section, item))
                                        )}
                                        {trailingSpacer > 0 ? (
                                            <li
                                                aria-hidden="true"
                                                style={{ height: trailingSpacer }}
                                            />
                                        ) : null}
                                    </ul>
                                </section>
                            )
                        })
                    })()}
                </div>
            </TooltipProvider>
        </MotionLazy>
    )
}

const ANIMATED_ROW_LIMIT = 60
const WINDOWED_ROW_THRESHOLD = 80
const ESTIMATED_ROW_HEIGHT_PX = 44
const SECTION_HEADING_PX = 28
const SECTION_CHROME_PX = 10
const SECTION_GAP_PX = 24
const WINDOW_OVERSCAN_PX = 600

const clockSections = new Set<SectionId>(['today', 'tomorrow', 'yesterday'])

/**
 * What a row's time column says: when the work happens, in the shape the section asks for.
 *
 * The order a person picked is not one of its inputs (QA1A-14). Sorting by edit or creation
 * date reorders the list; the date on a row keeps meaning the moment the work was planned
 * for, so a scheduled post cannot start reading like one that went out today.
 */
export function queueRowTimeLabel({
    locale,
    time,
    timeStyle,
    timeZone,
}: {
    readonly locale: string
    readonly time: number | null
    readonly timeStyle: 'clock' | 'weekday' | 'date'
    readonly timeZone: string
}) {
    if (time === null) return ''
    if (timeStyle === 'date') return formatSchedule(time, timeZone, locale)
    return formatProjectTime(time, timeZone, locale, {
        weekday: timeStyle === 'weekday',
        // The page names the zone once, beside its title.
        viewerTimeZone: timeZone,
    })
}

/**
 * A date-style label cut where the zone words begin, so the column can put them on
 * their own muted line instead of clipping mid-word (QA 0.8.0 P10). Every other
 * style is a clock time already short enough to stay on one line.
 */
export function queueRowTimeParts(args: {
    readonly locale: string
    readonly time: number | null
    readonly timeStyle: 'clock' | 'weekday' | 'date'
    readonly timeZone: string
}): { readonly label: string; readonly zone: string } {
    if (args.timeStyle !== 'date' || args.time === null) {
        return { label: queueRowTimeLabel(args), zone: '' }
    }
    return formatProjectDateTimeParts(args.time, args.timeZone, args.locale)
}

/**
 * The states a row may still show as a word. The sections already carry the state of the work
 * they hold (Drafts, Published, Cancelled, or a time), so repeating "Scheduled" on every row is
 * one fact told twice and the loudest thing in a calm list (QA1B-1, ADR-103 §2). What a section
 * cannot carry stays: the work that waits for a person, and why.
 */
const attentionRowStates = new Set<QueueRowState>(['due', 'failed', 'ambiguous', 'review_required'])

const quietStates: ReadonlySet<string> = new Set(['draft', 'ready', 'scheduled'])

function sectionLabel(id: SectionId) {
    if (id === 'attention') return m.queue_attention()
    if (id === 'today') return m.queue_section_today()
    if (id === 'tomorrow') return m.queue_section_tomorrow()
    if (id === 'week') return m.queue_section_this_week()
    if (id === 'later') return m.queue_section_later()
    if (id === 'unscheduled') return m.queue_section_unscheduled()
    if (id === 'published') return m.queue_published()
    if (id === 'cancelled') return m.queue_cancelled()
    if (id === 'yesterday') return m.queue_section_yesterday()
    return m.queue_section_earlier()
}

/** The publication a row's one visible action is about, most urgent first. */
function leadingWork(
    publications: readonly PublicationSummary[],
    due: ReadonlySet<string>
): { kind: 'publish' | 'retry' | 'review'; publication: PublicationSummary } | null {
    const dueOne = publications.find(
        publication => due.has(publication.id) && canRecordManualPublication(publication)
    )
    if (dueOne) return { kind: 'publish', publication: dueOne }
    const failed = publications.find(
        publication => publication.state === 'failed' && publication.deliveryMode === 'automatic'
    )
    if (failed) return { kind: 'retry', publication: failed }
    const ambiguous = publications.find(publication => publication.state === 'ambiguous')
    if (ambiguous) return { kind: 'review', publication: ambiguous }
    return null
}

type AgendaRowProps = {
    readonly animated: boolean
    readonly actions: QueueAgendaActions
    readonly browserSignedOutPublicationIds?: ReadonlySet<string>
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly error?: string | null
    readonly timeStyle: 'clock' | 'weekday' | 'date'
    readonly duePublicationIds: ReadonlySet<string>
    readonly item: AgendaItem
    readonly locale: string
    readonly onToggleSelection?: (
        publications: readonly PublicationSummary[],
        selected: boolean
    ) => void
    readonly onToggleComposerDraft?: (selected: boolean) => void
    readonly partlySelected: boolean
    readonly pending: boolean
    readonly readOnly: boolean
    readonly selected: boolean
    readonly timeZone: string
    readonly view: 'posts' | 'queue'
}

/**
 * Row equality for the memo: derivations upstream rebuild the item objects
 * and the due/signed-out sets on every publications change, so identity
 * comparison alone would re-render every row for a one-row update. Sets
 * compare through this row's own publications only; a publication object
 * itself compares by identity (the query cache keeps unchanged rows).
 */
function agendaRowPropsEqual(previous: AgendaRowProps, next: AgendaRowProps): boolean {
    if (
        previous.animated !== next.animated ||
        previous.actions !== next.actions ||
        previous.channelsById !== next.channelsById ||
        previous.error !== next.error ||
        previous.timeStyle !== next.timeStyle ||
        previous.locale !== next.locale ||
        previous.onToggleSelection !== next.onToggleSelection ||
        previous.onToggleComposerDraft !== next.onToggleComposerDraft ||
        previous.partlySelected !== next.partlySelected ||
        previous.pending !== next.pending ||
        previous.readOnly !== next.readOnly ||
        previous.selected !== next.selected ||
        previous.timeZone !== next.timeZone ||
        previous.view !== next.view ||
        previous.item.key !== next.item.key ||
        previous.item.composerDraft !== next.item.composerDraft
    ) {
        return false
    }
    const previousPublications = previous.item.publications
    const nextPublications = next.item.publications
    if (
        previousPublications.length !== nextPublications.length ||
        previousPublications.some((publication, index) => publication !== nextPublications[index])
    ) {
        return false
    }
    return previousPublications.every(
        publication =>
            previous.duePublicationIds.has(publication.id) ===
                next.duePublicationIds.has(publication.id) &&
            previous.browserSignedOutPublicationIds?.has(publication.id) ===
                next.browserSignedOutPublicationIds?.has(publication.id)
    )
}

/** Margin on top of the row exit duration before the stall watchdog fires. */
const EXIT_STALL_MARGIN_MS = 1000

/**
 * The M2 row motion, as data so a test can pin the contract: a removed row
 * leaves toward the row menu at its right end (x 32 with a fade over 180ms)
 * while the rows below glide up on spring crisp, and a row that returns (the
 * undo of a delete) enters from the right the way it left. No scale
 * anywhere. Reduced motion collapses every duration to an instant step and
 * drops the travel.
 */
export function queueRowMotion(reduce: boolean) {
    return {
        initial: reduce ? false : { opacity: 0, x: 24 },
        animate: { opacity: 1, x: 0 },
        exit: {
            opacity: 0,
            x: reduce ? 0 : 32,
            transition: { duration: reduce ? 0.01 : 0.18, ease: 'easeIn' as const },
        },
        transition: reduce
            ? { duration: 0.01 }
            : { layout: SPRINGS.crisp, x: SPRINGS.crisp, opacity: { duration: 0.18 } },
    }
}

const AgendaRow = memo(
    forwardRef<HTMLLIElement, AgendaRowProps>(function AgendaRow(
        {
            animated,
            actions,
            browserSignedOutPublicationIds,
            channelsById,
            error,
            timeStyle,
            duePublicationIds,
            item,
            locale,
            onToggleSelection,
            onToggleComposerDraft,
            partlySelected,
            pending,
            readOnly,
            selected,
            timeZone,
            view,
        }: AgendaRowProps,
        ref
    ) {
        if (item.composerDraft !== undefined) {
            return (
                <ComposerDraftRow
                    ref={ref}
                    animated={animated}
                    actions={actions}
                    channelsById={channelsById}
                    composerDraft={item.composerDraft}
                    locale={locale}
                    onToggleComposerDraft={onToggleComposerDraft}
                    readOnly={readOnly}
                    selected={selected}
                    timeZone={timeZone}
                    view={view}
                />
            )
        }
        const lead = item.publications[0]!
        const title = publicationIdentityLabel(lead)
        const excerpt =
            lead.postTitle?.trim() && lead.sourceExcerpt?.trim()
                ? shortExcerpt(lead.sourceExcerpt, 280)
                : null
        const work = readOnly ? null : leadingWork(item.publications, duePublicationIds)
        const timeParts = queueRowTimeParts({ locale, time: item.time, timeStyle, timeZone })
        const time = timeParts.label
        const browserSignedOut = item.publications.some(publication =>
            browserSignedOutPublicationIds?.has(publication.id)
        )
        const rowState = queueRowState(item.publications, duePublicationIds)
        // A channel that published without the post's GIF says so here, where its result is read.
        const rowGifOmitted =
            item.publications
                .map(publication => (publication as { readonly gif?: PublicationGif | null }).gif)
                .find(gif => gif?.delivery === 'omitted') ?? null
        // A post row holds several channels: the newest decision speaks for the row,
        // and a channel row has exactly one to speak for itself.
        const rowReview = latestClientReview(
            item.publications.map(publication => publication.clientReview)
        )
        // A post is Planned while any channel still waits; the count says how much is confirmed,
        // so a partly confirmed post cannot read as fully scheduled (QA N3).
        const confirmProgress = confirmedChannelProgress(item.publications)
        const linkProps =
            view === 'posts'
                ? ({
                      to: '/dashboard/projects/$projectId/posts/$postId',
                      params: { projectId: lead.projectId, postId: lead.postId },
                  } as const)
                : ({
                      to: '/dashboard/projects/$projectId/publications/$publicationId',
                      params: { projectId: lead.projectId, publicationId: lead.id },
                  } as const)
        const asksForPerson =
            work !== null || (rowState !== null && attentionRowStates.has(rowState))
        const rowClassName = cn(
            // Audit Q2: one line on a page and two on a phone, each opening the item.
            // The excerpt moved into the title's tooltip, so the list shows about twice
            // the work per screen instead of repeating a sentence per row.
            // Rows stay mounted; off-screen rows skip layout/paint via
            // content-visibility with the per-breakpoint intrinsic size.
            'group/row relative grid min-h-11 min-w-0 items-center gap-x-2 gap-y-1 rounded-md px-2 py-1 transition-colors hover:bg-surface-hover [content-visibility:auto] [contain-intrinsic-size:auto_56px] page-lg:[contain-intrinsic-size:auto_44px]',
            'grid-cols-[auto_minmax(0,1fr)_auto_auto] [grid-template-areas:"check_main_chip_menu""check_meta_meta_work"]',
            // On a phone the state and the action would leave the title a few letters:
            // they take a line of their own under it.
            asksForPerson &&
                'max-page-sm:grid-cols-[auto_minmax(0,1fr)_auto_2rem] max-page-sm:[grid-template-areas:"check_main_main_menu""check_meta_meta_meta""check_chip_work_work"]',
            'page-lg:flex page-lg:items-center page-lg:gap-x-3',
            selected && 'bg-primary/[0.07]'
        )
        const rowContent = (
            <>
                <div className="relative z-10 [grid-area:check]">
                    {onToggleSelection ? (
                        <SelectionCheckbox
                            checked={selected}
                            indeterminate={!selected && partlySelected}
                            dataPublicationSelectionToggle
                            className="opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-data-[selecting=true]:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                            label={
                                selected
                                    ? m.queue_deselect_publication({ title })
                                    : m.queue_select_publication({ title })
                            }
                            onChange={checked => onToggleSelection(item.publications, checked)}
                        />
                    ) : (
                        <span className="block w-0" />
                    )}
                </div>
                {/* On a phone the time, the cover and the channel marks share the second line;
                a page flattens them into the row's own line. */}
                <div className="flex min-w-0 items-center gap-2 [grid-area:meta] page-lg:contents">
                    <Tooltip disabled={!time}>
                        <TooltipTrigger
                            render={
                                <span
                                    className={cn(
                                        // The title link stretches an overlay across the row, so
                                        // the time lifts above it to keep its own tooltip.
                                        'relative z-10 flex min-w-0 shrink-0 flex-col leading-tight text-xs tabular-nums text-muted-foreground page-lg:w-[11.5rem] page-lg:text-sm',
                                        item.attention && 'text-state-attention'
                                    )}
                                />
                            }>
                            <span className="truncate">{time}</span>
                            {/* RC-080: a planned row says so under its time, in the same muted
                            step as the zone, so it never reads as a confirmed scheduled row
                            (which keeps no word at all, QA1B-1). */}
                            {rowState === 'planned' ? (
                                <span
                                    className="truncate text-[11px] text-muted-foreground page-lg:text-xs"
                                    data-queue-row-planned-state="true">
                                    {publicationStateLabel('planned')}
                                </span>
                            ) : null}
                        </TooltipTrigger>
                        <TooltipContent>
                            {timeParts.zone ? `${time}, ${timeParts.zone}` : time}
                        </TooltipContent>
                    </Tooltip>
                    {/* A page gives the cover a fixed slot, empty when the post has no media,
                    so the title column starts at one x on every row (QA batch C follow-up). */}
                    <div
                        className={cn(
                            'shrink-0 page-lg:block page-lg:size-8',
                            lead.mediaCount > 0 ? undefined : 'hidden'
                        )}>
                        {lead.mediaCount > 0 ? <RowThumbnail publication={lead} /> : null}
                    </div>
                    <ChannelMarks
                        channelsById={channelsById}
                        duePublicationIds={duePublicationIds}
                        locale={locale}
                        publications={item.publications}
                        timeZone={timeZone}
                        withName={view === 'queue'}
                    />
                    {rowReview ? (
                        <PublicationClientReviewMark
                            review={rowReview}
                            timeZone={timeZone}
                            locale={locale}
                        />
                    ) : null}
                </div>
                {/* The title is what a person looks for: the state and the action give way first. */}
                <div className="flex min-w-0 items-baseline gap-2 [grid-area:main] page-lg:min-w-48 page-lg:flex-1">
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                <Link
                                    {...linkProps}
                                    data-queue-row-link
                                    dir="auto"
                                    className="block min-w-0 truncate text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring/50"
                                />
                            }>
                            {title}
                        </TooltipTrigger>
                        <TooltipContent>
                            <span className="block">{title}</span>
                            {excerpt ? (
                                <span className="mt-1 block max-w-80 opacity-80">{excerpt}</span>
                            ) : null}
                        </TooltipContent>
                    </Tooltip>
                    {/* DESIGN.md queue row: time, title, an excerpt, a thumbnail and the channels.
                    A page has the width for the excerpt beside the title (QA1A-11); a phone
                    keeps it in the title's tooltip, where the row has two lines. */}
                    {excerpt ? (
                        <span
                            className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground page-lg:block"
                            data-queue-row-excerpt="true"
                            dir="auto">
                            {excerpt}
                        </span>
                    ) : null}
                </div>
                {work ? (
                    <div className="relative z-10 flex justify-end [grid-area:work]">
                        <RowWork
                            work={work}
                            actions={actions}
                            channel={channelsById.get(work.publication.channelId)}
                            many={item.publications.length > 1}
                            pending={pending}
                        />
                    </div>
                ) : null}
                {/*
                 * Audit Q2: the state is a word, in a slot whose right edge is the same on every
                 * row, so a column of states reads straight down the list whether or not a row
                 * carries an action. Only the state the section cannot carry is drawn here
                 * (QA1B-1): the work that waits for a person, and why it waits.
                 */}
                <div
                    className={cn(
                        'relative z-10 flex min-w-0 items-center justify-end gap-1.5 [grid-area:chip] page-lg:min-w-[7.5rem]',
                        asksForPerson && 'max-page-sm:justify-start'
                    )}>
                    {browserSignedOut ? (
                        // The chip carries the fact, the tooltip the next step (ADR-103 §1).
                        <Tooltip>
                            <TooltipTrigger
                                render={
                                    <StatusText
                                        // One bright badge in a row, at most.
                                        tone={
                                            rowState !== null && attentionRowStates.has(rowState)
                                                ? 'neutral'
                                                : 'attention'
                                        }
                                        variant="chip"
                                        className="max-w-40 truncate">
                                        <span data-browser-signed-out="true">
                                            {m.queue_browser_signed_out_label()}
                                        </span>
                                    </StatusText>
                                }
                            />
                            <TooltipContent>{m.queue_browser_signed_out()}</TooltipContent>
                        </Tooltip>
                    ) : null}
                    {rowGifOmitted === null ? null : (
                        <Suspense fallback={null}>
                            <QueueGifNote reason={rowGifOmitted.omittedReason ?? null} />
                        </Suspense>
                    )}
                    {rowState === 'planned' && showsConfirmProgress(confirmProgress) ? (
                        <span
                            data-queue-confirm-progress="true"
                            className="truncate text-xs tabular-nums text-muted-foreground">
                            {m.publication_confirm_progress({
                                confirmed: confirmProgress.confirmed,
                                total: confirmProgress.total,
                            })}
                        </span>
                    ) : null}
                    <PublicationRecurrenceMark publication={lead} />
                    {lead.unresolvedCommentCount > 0 ? (
                        <span
                            className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                            aria-label={m.post_comment_unresolved_count({
                                count: lead.unresolvedCommentCount,
                            })}>
                            <ChatDotsIcon aria-hidden="true" className="size-3.5" />
                            <span aria-hidden="true" className="tabular-nums">
                                {formatMessageNumber(lead.unresolvedCommentCount, locale)}
                            </span>
                        </span>
                    ) : null}
                    {rowState === null || !attentionRowStates.has(rowState) ? null : (
                        <span data-queue-state-chip="true">
                            {rowState === 'review_required' ? (
                                // The chip carries the fact, the tooltip says why and what to do
                                // about it: the post page opens on that channel version (QA N5).
                                <Tooltip>
                                    {/* The chip takes no events itself: what is around it does. */}
                                    <TooltipTrigger render={<span className="inline-flex" />}>
                                        <StatusText tone="attention" variant="chip">
                                            <span data-publication-review-required="true">
                                                {m.editor_target_review_required()}
                                            </span>
                                        </StatusText>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                        <Suspense
                                            fallback={
                                                <span className="block">
                                                    {m.publication_review_content_rules_note()}
                                                </span>
                                            }>
                                            <ReviewReason
                                                projectId={lead.projectId}
                                                publicationId={
                                                    (
                                                        item.publications.find(
                                                            ({ draftReviewState }) =>
                                                                draftReviewState ===
                                                                'review_required'
                                                        ) ?? lead
                                                    ).id
                                                }
                                            />
                                        </Suspense>
                                        <span className="mt-1 block opacity-80">
                                            {m.publication_review_open_channel_hint()}
                                        </span>
                                    </TooltipContent>
                                </Tooltip>
                            ) : rowState === 'due' ? (
                                // Issue #646: a past-due manual destination still waits for a
                                // confirmation, and the chip says so instead of reading as
                                // merely Scheduled. It does not claim the post is not live.
                                <StatusText tone="attention" variant="chip" className="max-w-48">
                                    <span
                                        className="truncate"
                                        data-queue-confirmation-pending="true">
                                        {/* The late time beside it already reads in the same color. */}
                                        {dueStateLabel()}
                                    </span>
                                </StatusText>
                            ) : (
                                <PublicationStatus
                                    roll
                                    late={
                                        rowState === 'failed' &&
                                        item.publications.every(
                                            one => one.state !== 'failed' || isLatePost(one)
                                        )
                                    }
                                    state={rowState}
                                    variant="chip"
                                />
                            )}
                        </span>
                    )}
                </div>
                <div className="relative z-10 flex items-center justify-end [grid-area:menu]">
                    <RowMenu
                        actions={actions}
                        channelsById={channelsById}
                        error={error}
                        item={item}
                        lead={work?.publication.id}
                        pending={pending}
                        readOnly={readOnly}
                        timeZone={timeZone}
                        title={title}
                        view={view}
                    />
                </div>
            </>
        )
        const rowDataProps = {
            'data-publication-selection-card': 'true' as const,
            'data-publication-selection-active': selected || undefined,
            'data-queue-post-group': view === 'posts' ? item.postId : undefined,
            'data-queue-row': (view === 'posts' ? 'post' : 'channel') as 'post' | 'channel',
            'data-queue-row-key': item.key,
            'data-queue-row-state': rowState ?? undefined,
        }
        if (!animated) {
            return (
                <li ref={ref} {...rowDataProps} className={rowClassName}>
                    {rowContent}
                </li>
            )
        }
        return (
            <AnimatedAgendaRowItem
                ref={ref}
                rowKey={item.key}
                className={rowClassName}
                dataProps={rowDataProps}>
                {rowContent}
            </AnimatedAgendaRowItem>
        )
    }),
    agendaRowPropsEqual
)

const AnimatedAgendaRowItem = forwardRef<
    HTMLLIElement,
    {
        readonly rowKey: string
        readonly className: string
        readonly dataProps: Record<string, string | boolean | undefined>
        readonly children: ReactNode
    }
>(function AnimatedAgendaRowItem({ rowKey, className, dataProps, children }, ref) {
    const { reduce } = useMotionPrefs()
    const rowMotion = queueRowMotion(reduce)
    // M2 exit surface: the moment a row's exit starts it leaves every
    // query and interaction surface, so the row gliding up beneath is
    // clickable as soon as it is visible (the M6 chip rule). Presence is
    // read here with useIsPresent: the subscribing usePresence registers
    // with AnimatePresence and, never calling safeToRemove, would hold
    // the exiting row mounted after its exit animation finished.
    const isPresent = useIsPresent()
    // Exit stall safety net: motion 12.x can leave an exiting row mounted
    // forever when its exit never completes (upstream #4049 and friends,
    // fixed only in 15.x). If the row is still mounted this long after its
    // exit started, the exit stalled: render nothing so the motion
    // consumers unmount, unregister, and AnimatePresence evicts the row.
    // Logged outside production so the net cannot hide a real bug.
    const stalled = useExitWatchdog(
        isPresent,
        rowMotion.exit.transition.duration * 1000 + EXIT_STALL_MARGIN_MS,
        rowKey
    )
    if (stalled) return null
    return (
        <motion.li
            ref={ref}
            layout
            {...exitSurfaceProps(isPresent)}
            {...dataProps}
            initial={rowMotion.initial}
            animate={rowMotion.animate}
            exit={rowMotion.exit}
            transition={rowMotion.transition}
            className={className}>
            {children}
        </motion.li>
    )
})

/**
 * The author's unfinished composer draft (PUB-10): one row like any draft, opening the
 * composer, which restores the saved server draft. It carries the same checkbox
 * and menu as a saved draft (verify-01): the checkbox joins the selection and
 * the menu discards the server recovery point.
 */
const ComposerDraftRow = forwardRef<
    HTMLLIElement,
    {
        readonly animated: boolean
        readonly actions: QueueAgendaActions
        readonly channelsById: ReadonlyMap<string, ChannelIdentity>
        readonly composerDraft: NonNullable<AgendaItem['composerDraft']>
        readonly locale: string
        readonly onToggleComposerDraft?: (selected: boolean) => void
        readonly readOnly: boolean
        readonly selected: boolean
        readonly timeZone: string
        readonly view: 'posts' | 'queue'
    }
>(function ComposerDraftRow(
    {
        animated,
        actions,
        channelsById,
        composerDraft,
        locale,
        onToggleComposerDraft,
        readOnly,
        selected,
        timeZone,
        view,
    },
    ref
) {
    const title = composerDraft.title
    const channels = composerDraft.channelIds
        .map(channelId => channelsById.get(channelId))
        .filter(channel => channel !== undefined)
    const rowClassName = cn(
        'group/row relative grid min-h-11 min-w-0 items-center gap-x-2 gap-y-1 rounded-md px-2 py-1 transition-colors hover:bg-surface-hover [content-visibility:auto] [contain-intrinsic-size:auto_56px] page-lg:[contain-intrinsic-size:auto_44px]',
        'grid-cols-[auto_minmax(0,1fr)_auto_auto] [grid-template-areas:"check_main_chip_menu""check_meta_meta_work"]',
        'page-lg:flex page-lg:items-center page-lg:gap-x-3',
        selected && 'bg-primary/[0.07]'
    )
    const rowDataProps = {
        'data-queue-row': 'composer-draft' as const,
        'data-publication-selection-active': selected || undefined,
    }
    const rowContent = (
        <>
            <div className="relative z-10 [grid-area:check]">
                {onToggleComposerDraft ? (
                    <SelectionCheckbox
                        checked={selected}
                        dataPublicationSelectionToggle
                        className="opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-data-[selecting=true]:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                        label={
                            selected
                                ? m.queue_deselect_publication({ title })
                                : m.queue_select_publication({ title })
                        }
                        onChange={checked => onToggleComposerDraft(checked)}
                    />
                ) : (
                    <span className="block w-0" />
                )}
            </div>
            <div className="flex min-w-0 items-center gap-2 [grid-area:meta] page-lg:contents">
                <span className="min-w-0 shrink-0 truncate text-xs tabular-nums text-muted-foreground page-lg:w-[11.5rem] page-lg:text-sm">
                    {formatProjectDateTime(composerDraft.updatedAt, timeZone, locale)}
                </span>
                {composerDraft.hasMedia ? (
                    <span
                        aria-hidden="true"
                        className="relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-control text-muted-foreground">
                        <GalleryIcon className="size-4" />
                    </span>
                ) : (
                    // Same spacer as an agenda row with no cover, so both kinds of row
                    // keep the title and the state chip in one column.
                    <span
                        aria-hidden="true"
                        className="hidden shrink-0 page-lg:block page-lg:size-8"
                    />
                )}
                <div
                    className="flex min-w-0 items-center gap-2 page-lg:w-52 page-lg:shrink-0"
                    data-queue-channels>
                    {channels.map(channel => (
                        <span key={channel.id} className="flex min-w-0 items-center gap-2">
                            <ChannelAvatar
                                channel={channel}
                                size="sm"
                                className="shrink-0 rounded-full"
                            />
                            <span
                                className={cn(
                                    'min-w-0 truncate text-sm text-muted-foreground page-lg:max-w-40',
                                    view === 'posts' && 'hidden page-lg:block'
                                )}
                                dir="auto">
                                {channel.name}
                            </span>
                        </span>
                    ))}
                </div>
            </div>
            <div className="min-w-0 [grid-area:main] page-lg:min-w-0 page-lg:flex-1">
                <Tooltip>
                    <TooltipTrigger
                        render={
                            <Link
                                to="/dashboard/projects/$projectId/publications/new"
                                params={{ projectId: composerDraft.projectId }}
                                search={{ date: undefined }}
                                data-queue-row-link
                                dir="auto"
                                className="block truncate text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring/50"
                            />
                        }>
                        {title}
                    </TooltipTrigger>
                    <TooltipContent>{title}</TooltipContent>
                </Tooltip>
            </div>
            {/* The Drafts section already says this row is a draft (QA1B-1). */}
            <div className="relative z-10 flex min-w-0 items-center justify-end gap-1.5 [grid-area:chip] page-lg:min-w-[7.5rem]" />
            {!readOnly && actions.onDiscardComposerDraft ? (
                <div className="relative z-10 flex items-center justify-end [grid-area:menu]">
                    <DropdownMenu modal={false}>
                        <DropdownMenuTrigger
                            render={
                                <IconButton
                                    data-composer-draft-row-actions="true"
                                    label={m.queue_row_actions({ title })}
                                    size="icon-sm"
                                    variant="ghost">
                                    <MenuDotsVerticalIcon aria-hidden="true" />
                                </IconButton>
                            }
                        />
                        <DropdownMenuContent align="end" className="min-w-48">
                            <DropdownMenuItem
                                render={
                                    <Link
                                        to="/dashboard/projects/$projectId/publications/new"
                                        params={{ projectId: composerDraft.projectId }}
                                        search={{ date: undefined }}
                                    />
                                }>
                                <DocumentTextIcon aria-hidden="true" />
                                {m.post_view()}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                variant="destructive"
                                onClick={() => actions.onDiscardComposerDraft?.()}>
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {m.queue_discard_draft()}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            ) : null}
        </>
    )
    if (!animated) {
        return (
            <li ref={ref} {...rowDataProps} className={rowClassName}>
                {rowContent}
            </li>
        )
    }
    return (
        <AnimatedAgendaRowItem
            ref={ref}
            rowKey={`composer-draft:${composerDraft.id}`}
            className={rowClassName}
            dataProps={rowDataProps}>
            {rowContent}
        </AnimatedAgendaRowItem>
    )
})

function RowThumbnail({ publication }: { readonly publication: PublicationSummary }) {
    const assetId = publication.mediaAssetIds?.[0]
    return (
        <span
            aria-hidden="true"
            className="relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-control text-muted-foreground">
            <GalleryIcon className="size-4" />
            {assetId ? (
                <img
                    alt=""
                    className="absolute inset-0 size-full object-cover"
                    loading="lazy"
                    decoding="async"
                    onError={event => {
                        event.currentTarget.style.display = 'none'
                    }}
                    src={api.mediaContentUrl(publication.projectId, assetId, 'thumbnail')}
                />
            ) : null}
        </span>
    )
}

/** Each channel as its mark with a state dot; the mark opens that channel's version. */
function ChannelMarks({
    channelsById,
    duePublicationIds,
    locale,
    publications,
    timeZone,
    withName,
}: {
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly duePublicationIds: ReadonlySet<string>
    readonly locale: string
    readonly publications: readonly PublicationSummary[]
    readonly timeZone: string
    /**
     * ADR-103 §3: the channel is named where the width pays for it. A By-channel row is one
     * channel and names it; a By-post row carries several, so it shows their marks and the
     * names stay in each mark's label and tooltip. Naming every channel of a four-channel post
     * left the title a few characters wide (audit Q2).
     */
    readonly withName: boolean
}) {
    // A page reserves one mark column, so the title starts at the same x whether the post
    // went to one channel or four; the rest stay counted as a numeral (QA batch C follow-up).
    const limit = withName ? 6 : 4
    const shown = publications.slice(0, limit)
    return (
        // The title link's overlay covers the row so a click anywhere opens the item; the
        // marks stay above it, or their own link to one channel version is unreachable.
        <div
            className={cn(
                'relative z-10 flex min-w-0 items-center',
                // A named row is one mark and its channel name; a mark row is the stack.
                withName ? 'page-lg:w-52 page-lg:shrink-0' : 'page-lg:w-[8.75rem] page-lg:shrink-0'
            )}
            data-queue-channels>
            {/* The state dot hangs 8 px past its mark, so the marks keep a gap that a dot
                cannot cross: four channels read as four marks, never as a smudge (QA2A-22). */}
            <div className="flex min-w-0 items-center gap-3.5">
                {shown.map(publication => {
                    const due = duePublicationIds.has(publication.id)
                    // The mark names the state and its time; the attention colour marks the
                    // work that waits for a person. The delivery mode stays in the composer.
                    // A past-due manual destination names the pending confirmation, and a
                    // marked one names both of its times (issue #646).
                    const state = due
                        ? m.publication_confirmation_pending_past_due()
                        : isLatePost(publication)
                          ? m.post_late_label()
                          : publicationStateLabel(publication.state)
                    const manualTimes = manualPublicationTimestamps(publication)
                    const when = deliveredAt(publication)
                    const label = showsBothManualTimes(manualTimes)
                        ? [
                              publication.channelName,
                              state,
                              m.publication_scheduled_for({
                                  date: formatSchedule(manualTimes.scheduledFor, timeZone, locale),
                              }),
                              m.publication_marked_published_at({
                                  date: formatSchedule(
                                      manualTimes.markedPublishedAt,
                                      timeZone,
                                      locale
                                  ),
                              }),
                          ]
                              .filter(Boolean)
                              .join(', ')
                        : [
                              publication.channelName,
                              state,
                              when === null ? null : formatSchedule(when, timeZone, locale),
                          ]
                              .filter(Boolean)
                              .join(', ')
                    return (
                        <Tooltip key={publication.id}>
                            <TooltipTrigger
                                render={
                                    <Link
                                        to="/dashboard/projects/$projectId/publications/$publicationId"
                                        params={{
                                            projectId: publication.projectId,
                                            publicationId: publication.id,
                                        }}
                                        aria-label={label}
                                        data-publication-edit-link="true"
                                        data-queue-channel-state={due ? 'due' : publication.state}
                                        className="flex min-w-0 items-center gap-2 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                        <span className="relative flex shrink-0 rounded-full ring-2 ring-surface-raised">
                                            <ChannelAvatar
                                                channel={
                                                    channelsById.get(publication.channelId) ?? {
                                                        id: publication.channelId,
                                                        name: publication.channelName,
                                                        profileId: '',
                                                    }
                                                }
                                                size="sm"
                                                className="rounded-full"
                                            />
                                            {/* A plan that is on track needs no mark; one that is not does. */}
                                            {due || !quietStates.has(publication.state) ? (
                                                <span
                                                    aria-hidden="true"
                                                    className={cn(
                                                        'absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface-raised',
                                                        statusDotClass(
                                                            due
                                                                ? 'attention'
                                                                : publicationStatusTone(
                                                                      publication.state
                                                                  )
                                                        )
                                                    )}
                                                />
                                            ) : null}
                                        </span>
                                        {withName ? (
                                            <span
                                                className="min-w-0 truncate text-sm text-muted-foreground page-lg:max-w-56"
                                                dir="auto">
                                                {publication.channelName}
                                            </span>
                                        ) : null}
                                    </Link>
                                }
                            />
                            <TooltipContent>{label}</TooltipContent>
                        </Tooltip>
                    )
                })}
            </div>
            {publications.length > shown.length ? (
                <span className="ms-1.5 text-xs tabular-nums text-muted-foreground">
                    +{formatMessageNumber(publications.length - shown.length)}
                </span>
            ) : null}
        </div>
    )
}

function RowWork({
    actions,
    channel,
    many,
    pending,
    work,
}: {
    readonly actions: QueueAgendaActions
    readonly channel: ChannelIdentity | undefined
    readonly many: boolean
    readonly pending: boolean
    readonly work: NonNullable<ReturnType<typeof leadingWork>>
}) {
    const { kind, publication } = work
    const reconnect = useFailedForConnection(publication)
    if (kind === 'retry' && reconnect)
        return (
            <ReconnectChannelLink
                publication={publication}
                aria-label={
                    many
                        ? `${m.publication_reconnect_channel()}: ${publication.channelName}`
                        : undefined
                }
            />
        )
    if (kind === 'review')
        return (
            <Button
                data-publication-action="review-outcome"
                nativeButton={false}
                render={
                    <Link
                        to="/dashboard/projects/$projectId/publications/$publicationId"
                        params={{ projectId: publication.projectId, publicationId: publication.id }}
                    />
                }
                size="sm"
                variant="secondary">
                <ClipboardCheckIcon aria-hidden="true" />
                {m.publication_review_outcome()}
            </Button>
        )
    const handler = kind === 'publish' ? actions.onPublish : actions.onRetry
    if (!handler) return null
    const label =
        kind === 'publish'
            ? m.publication_record_published()
            : isLatePost(publication)
              ? m.composer_publish_now_label()
              : m.publication_retry_delivery()
    return (
        <Button
            data-publication-action={kind === 'publish' ? 'record-published' : 'retry'}
            // A row of several channels names the one this acts on (audit Q4): the same verb
            // on four channels must not pick one silently. A phone shows the mark instead.
            aria-label={many ? `${label}: ${publication.channelName}` : undefined}
            disabled={pending}
            onClick={() => void handler(publication.id)}
            size="sm"
            variant="secondary"
            className="max-page-lg:px-2">
            {many && channel ? (
                <ChannelAvatar channel={channel} size="xs" className="rounded-full" />
            ) : kind === 'publish' ? (
                <CheckIcon aria-hidden="true" />
            ) : (
                <RestartIcon aria-hidden="true" />
            )}
            <span>{label}</span>
            {many ? (
                <span
                    className="hidden max-w-40 truncate align-middle page-xl:inline-block"
                    dir="auto">
                    {' '}
                    {`(${publication.channelName})`}
                </span>
            ) : null}
        </Button>
    )
}

function RowMenu({
    actions,
    channelsById,
    error,
    item,
    lead,
    pending,
    readOnly,
    timeZone,
    title,
    view,
}: {
    readonly actions: QueueAgendaActions
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly error?: string | null
    readonly item: AgendaItem
    /** The publication whose action is already in view. */
    readonly lead: string | undefined
    readonly pending: boolean
    readonly readOnly: boolean
    readonly timeZone: string
    readonly title: string
    readonly view: 'posts' | 'queue'
}) {
    const [copyLink, copyDialog] = useCopyPublicationLink()
    // Lives outside the menu content, which unmounts when the menu closes (PUB-22).
    const [confirmPublication, setConfirmPublication] = useState<PublicationSummary | null>(null)
    const [reviewLinkOpen, setReviewLinkOpen] = useState(false)
    const first = item.publications[0]!
    // Sharing for review is offered for the channels of this row that have not
    // gone out, in the order the row shows them.
    const reviewDestinations: ReviewLinkDestination[] = readOnly
        ? []
        : item.publications
              .filter(publication => shareableForReview.has(publication.state))
              .map(publication => {
                  const channel = channelsById.get(publication.channelId)
                  return {
                      publicationId: publication.id,
                      channelName: publication.channelName,
                      ...(channel === undefined ? {} : { channel }),
                  }
              })
    const scheduled = item.publications.filter(publication => publication.state === 'scheduled')
    const channelItems = (publication: PublicationSummary) => (
        <ChannelItems
            actions={actions}
            copyLink={copyLink}
            lead={lead}
            onRequestPublish={target => {
                if (needsManualPublishConfirmation(target)) setConfirmPublication(target)
                else void actions.onPublish?.(target.id)
            }}
            pending={pending}
            publication={publication}
            readOnly={readOnly}
        />
    )
    return (
        <>
            <DropdownMenu modal={false}>
                <DropdownMenuTrigger
                    render={
                        <IconButton
                            data-publication-row-actions="true"
                            label={m.queue_row_actions({ title })}
                            size="icon-sm"
                            variant="ghost">
                            <MenuDotsVerticalIcon aria-hidden="true" />
                        </IconButton>
                    }
                />
                <DropdownMenuContent align="end" className="min-w-48">
                    <DropdownMenuItem
                        render={
                            <Link
                                to="/dashboard/projects/$projectId/posts/$postId"
                                params={{ projectId: first.projectId, postId: first.postId }}
                            />
                        }>
                        <DocumentTextIcon aria-hidden="true" />
                        {m.post_view()}
                    </DropdownMenuItem>
                    {view === 'queue' || item.publications.length === 1
                        ? channelItems(first)
                        : item.publications.map(publication => (
                              <DropdownMenuSub key={publication.id}>
                                  <DropdownMenuSubTrigger data-queue-channel-menu={publication.id}>
                                      {publication.channelName}
                                  </DropdownMenuSubTrigger>
                                  <DropdownMenuSubContent>
                                      {channelItems(publication)}
                                  </DropdownMenuSubContent>
                              </DropdownMenuSub>
                          ))}
                    {reviewDestinations.length > 0 ? (
                        <DropdownMenuItem
                            data-queue-share-review={first.id}
                            disabled={pending}
                            onClick={() => setReviewLinkOpen(true)}>
                            <ShareIcon aria-hidden="true" />
                            {m.approval_share_for_review()}
                        </DropdownMenuItem>
                    ) : null}
                    {!readOnly && actions.onDuplicatePost ? (
                        <DropdownMenuItem
                            disabled={pending}
                            onClick={() => actions.onDuplicatePost?.(first.postId)}>
                            <CopyIcon aria-hidden="true" />
                            {m.post_duplicate_as_draft()}
                        </DropdownMenuItem>
                    ) : null}
                    {!readOnly &&
                    ((actions.onCancelPost && scheduled.length > 0) || actions.onDeletePost) ? (
                        <DropdownMenuSeparator />
                    ) : null}
                    {!readOnly && actions.onCancelPost && scheduled.length > 0 ? (
                        <DropdownMenuItem
                            data-queue-cancel-post={item.postId}
                            disabled={pending}
                            onClick={() => actions.onCancelPost?.(item.postId, scheduled)}>
                            <ForbiddenIcon aria-hidden="true" />
                            {m.post_cancel_all()}
                        </DropdownMenuItem>
                    ) : null}
                    {!readOnly && actions.onDeletePost ? (
                        <DropdownMenuItem
                            data-queue-delete-post={item.postId}
                            disabled={pending}
                            variant="destructive"
                            onClick={() => actions.onDeletePost?.(item.postId, item.publications)}>
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                            {m.post_move_to_trash()}
                        </DropdownMenuItem>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>
            {copyDialog}
            {reviewDestinations.length > 0 ? (
                <Suspense fallback={null}>
                    <PublicationReviewLinkDialog
                        open={reviewLinkOpen}
                        onOpenChange={setReviewLinkOpen}
                        projectId={first.projectId}
                        destinations={reviewDestinations}
                        requestId={null}
                        timeZone={timeZone}
                    />
                </Suspense>
            ) : null}
            {confirmPublication !== null && actions.onPublish ? (
                <ManualPublishConfirmDialog
                    error={error}
                    open={confirmPublication !== null}
                    onOpenChange={open => {
                        if (!open) setConfirmPublication(null)
                    }}
                    publication={confirmPublication}
                    timeZone={timeZone}
                    onConfirm={externalUrl =>
                        actions.onPublish!(confirmPublication.id, externalUrl, true)
                    }
                />
            ) : null}
        </>
    )
}

/** What one channel of a row can do, besides the action already in view. */
function ChannelItems({
    actions,
    copyLink,
    lead,
    onRequestPublish,
    pending,
    publication,
    readOnly,
}: {
    readonly actions: QueueAgendaActions
    readonly copyLink: (publication: PublicationSummary) => void
    readonly lead: string | undefined
    readonly onRequestPublish: (publication: PublicationSummary) => void
    readonly pending: boolean
    readonly publication: PublicationSummary
    readonly readOnly: boolean
}): ReactNode {
    const editable = !readOnly && canEditPublication(publication.state)
    const draft = publication.state === 'draft'
    const params = { projectId: publication.projectId, publicationId: publication.id }
    return (
        <>
            <DropdownMenuItem
                render={
                    <Link
                        to="/dashboard/projects/$projectId/publications/$publicationId"
                        params={params}
                    />
                }>
                {editable ? <PenIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
                {editable ? m.queue_edit_channel() : m.queue_view_channel()}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => copyLink(publication)}>
                <LinkIcon aria-hidden="true" />
                {m.publication_copy_link()}
            </DropdownMenuItem>
            {!readOnly && publication.state === 'planned' && actions.onConfirmPlanned ? (
                // RC-080: the row menu offers the confirmation the planned state waits for.
                <DropdownMenuItem
                    data-publication-action="confirm-planned"
                    disabled={pending}
                    onClick={() => void actions.onConfirmPlanned?.(publication)}>
                    <CheckIcon aria-hidden="true" />
                    {m.publication_confirm_schedule()}
                </DropdownMenuItem>
            ) : null}
            {!readOnly &&
            publication.id !== lead &&
            canRecordManualPublication(publication) &&
            actions.onPublish ? (
                <DropdownMenuItem
                    data-publication-action="record-published"
                    disabled={pending}
                    onClick={() => onRequestPublish(publication)}>
                    <CheckIcon aria-hidden="true" />
                    {m.publication_record_published()}
                </DropdownMenuItem>
            ) : null}
            {!readOnly &&
            publication.id !== lead &&
            publication.state === 'failed' &&
            publication.deliveryMode === 'automatic' &&
            actions.onRetry ? (
                <DropdownMenuItem
                    data-publication-action="retry"
                    disabled={pending}
                    onClick={() => void actions.onRetry?.(publication.id)}>
                    <RestartIcon aria-hidden="true" />
                    {isLatePost(publication)
                        ? m.composer_publish_now_label()
                        : m.publication_retry_delivery()}
                </DropdownMenuItem>
            ) : null}
            {!readOnly &&
            publication.state === 'published' &&
            publication.deliveryMode === 'manual' &&
            actions.onUndoPublish ? (
                <DropdownMenuItem
                    data-publication-action="undo-publish"
                    disabled={pending}
                    onClick={() => void actions.onUndoPublish?.(publication.id)}>
                    <UndoLeftIcon aria-hidden="true" />
                    {m.publication_undo_publish()}
                </DropdownMenuItem>
            ) : null}
            {!readOnly && draft && actions.onDuplicateDraft ? (
                <DropdownMenuItem
                    disabled={pending}
                    onClick={() => actions.onDuplicateDraft?.(publication.id)}>
                    <CopyIcon aria-hidden="true" />
                    {m.queue_duplicate_draft()}
                </DropdownMenuItem>
            ) : null}
            {!readOnly && draft && actions.onDeleteDraft ? (
                <DropdownMenuItem
                    disabled={pending}
                    variant="destructive"
                    onClick={() => actions.onDeleteDraft?.(publication)}>
                    <TrashBinMinimalisticIcon aria-hidden="true" />
                    {m.queue_delete_draft()}
                </DropdownMenuItem>
            ) : null}
        </>
    )
}
