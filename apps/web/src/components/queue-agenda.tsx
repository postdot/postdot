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
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { Link } from '@tanstack/react-router'
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import {
    PublicationStatus,
    SelectionCheckbox,
    formatSchedule,
    publicationStateLabel,
    publicationStatusTone,
    useCopyPublicationLink,
} from '@/components/dashboard-publication-parts'
import { ChannelAvatar } from '@/components/identity-visuals'
import { ManualPublishConfirmDialog } from '@/components/manual-publish-confirm-dialog'
import { StatusText, statusDotClass } from '@/components/status-text'
import { api, type Channel, type PublicationSummary } from '@/lib/api'
import { formatProjectDateTime, formatProjectTime } from '@/lib/date-time'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { publicationIdentityLabel, shortExcerpt } from '@/lib/publication-identity'
import {
    canEditPublication,
    canRecordManualPublication,
    needsManualPublishConfirmation,
} from '@/lib/publication-lifecycle'
import {
    agendaSections,
    deliveredAt,
    queueRowState,
    type AgendaItem,
    type AgendaSectionId as SectionId,
    type PublicationQueueSort,
    type QueueRowState,
} from '@/lib/publication-queue'
import * as m from '@/paraglide/messages.js'

type ChannelIdentity = Pick<Channel, 'id' | 'name' | 'profileId'>

export interface QueueAgendaActions {
    readonly onPublish?: (publicationId: string, externalUrl?: string) => Promise<boolean>
    readonly onUndoPublish?: (publicationId: string) => Promise<boolean>
    readonly onRetry?: (publicationId: string) => Promise<boolean>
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
export function QueueAgenda({
    actions,
    browserSignedOutPublicationIds,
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
    const sections = useMemo(
        () =>
            agendaSections(
                publications,
                view,
                sort,
                duePublicationIds,
                timeZone,
                Date.now(),
                composerDraft
            ),
        [publications, view, sort, duePublicationIds, timeZone, composerDraft]
    )
    const selecting = selectedPublicationIds.size > 0
    // Windowing: with 1,000+ loaded rows the DOM itself is the cost (mount,
    // unmount and layout of every row on any structural change), so off-screen
    // sections collapse to height placeholders and visible sections render only
    // the items near the viewport, with li spacers keeping total height (and
    // therefore scroll position and restoration) intact. Until the viewport is
    // measured — first paint, and non-browser renderers — everything renders.
    const rootRef = useRef<HTMLDivElement>(null)
    const [viewport, setViewport] = useState<{ top: number; bottom: number } | null>(null)
    const [rowHeights, setRowHeights] = useState<ReadonlyMap<string, number>>(new Map())
    useEffect(() => {
        const root = rootRef.current
        if (root === null) return
        let frame = 0
        const update = () => {
            frame = 0
            const scroller = root.closest<HTMLElement>('[data-dashboard-scroll]')
            const rootRect = root.getBoundingClientRect()
            if (
                scroller !== null &&
                (scroller.style.overflowY === 'auto' ||
                    scroller.style.overflowY === 'scroll' ||
                    getComputedStyle(scroller).overflowY === 'auto' ||
                    getComputedStyle(scroller).overflowY === 'scroll')
            ) {
                const box = scroller.getBoundingClientRect()
                setViewport({ top: box.top - rootRect.top, bottom: box.bottom - rootRect.top })
            } else {
                setViewport({
                    top: -rootRect.top,
                    bottom: -rootRect.top + window.innerHeight,
                })
            }
        }
        const schedule = () => {
            if (frame === 0) frame = requestAnimationFrame(update)
        }
        update()
        window.addEventListener('scroll', schedule, true)
        window.addEventListener('resize', schedule)
        return () => {
            window.removeEventListener('scroll', schedule, true)
            window.removeEventListener('resize', schedule)
            if (frame !== 0) cancelAnimationFrame(frame)
        }
    }, [])
    useEffect(() => {
        if (viewport === null) return
        const root = rootRef.current
        if (root === null) return
        const measured = new Map<string, number>()
        for (const row of root.querySelectorAll<HTMLElement>('[data-queue-row]')) {
            measured.set(row.dataset.queueRowKey ?? '', row.offsetHeight)
        }
        for (const heading of root.querySelectorAll<HTMLElement>('[data-queue-section-heading]')) {
            measured.set(`header:${heading.dataset.queueSectionHeading}`, heading.offsetHeight)
        }
        let changed = false
        for (const [key, height] of measured) {
            if (key !== '' && Math.abs((rowHeights.get(key) ?? -1) - height) > 1) changed = true
        }
        if (changed) {
            setRowHeights(previous => {
                const next = new Map(previous)
                for (const [key, height] of measured) {
                    if (key !== '') next.set(key, height)
                }
                return next
            })
        }
    })
    const renderItem = (section: (typeof sections)[number], item: AgendaItem) => (
        <AgendaRow
            key={item.key}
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
    const overscan = 600
    const windowTop = viewport === null ? null : viewport.top - overscan
    const windowBottom = viewport === null ? null : viewport.bottom + overscan
    let sectionCursor = 0
    return (
        <TooltipProvider delay={350}>
            {/* Selection visibility rides a data attribute + group-data CSS, not a
                per-row prop: flipping `selecting` must not re-render every row. */}
            <div
                ref={rootRef}
                className="group mt-4 space-y-6"
                data-publication-list="true"
                data-queue-agenda
                data-selecting={selecting ? 'true' : undefined}>
                {sections.map((section, sectionIndex) => {
                    const gap = sectionIndex === 0 ? 0 : 24
                    const headerHeight =
                        section.id === 'all'
                            ? 0
                            : (rowHeights.get(`header:${section.id}`) ?? 22) + 8
                    const itemHeights = section.items.map(item => rowHeights.get(item.key) ?? 44)
                    const itemsHeight = itemHeights.reduce((sum, height) => sum + height, 0)
                    const sectionHeight = headerHeight + itemsHeight + 8
                    const sectionTop = sectionCursor + gap
                    sectionCursor = sectionTop + sectionHeight
                    if (
                        windowTop !== null &&
                        windowBottom !== null &&
                        (sectionTop + sectionHeight <= windowTop || sectionTop >= windowBottom)
                    ) {
                        return (
                            <div
                                key={section.id}
                                aria-hidden="true"
                                style={{ height: sectionHeight }}
                            />
                        )
                    }
                    let itemTop = sectionTop + headerHeight + 4
                    let rangeStart = 0
                    let rangeEnd = section.items.length
                    if (windowTop !== null && windowBottom !== null) {
                        rangeStart = section.items.length
                        rangeEnd = 0
                        section.items.forEach((item, index) => {
                            const top = itemTop
                            itemTop += itemHeights[index]!
                            if (top + itemHeights[index]! > windowTop && top < windowBottom) {
                                rangeStart = Math.min(rangeStart, index)
                                rangeEnd = Math.max(rangeEnd, index + 1)
                            }
                        })
                        if (rangeEnd === 0) {
                            rangeStart = 0
                            rangeEnd = section.items.length
                        }
                    }
                    const topSpacer = itemHeights.slice(0, rangeStart).reduce((a, b) => a + b, 0)
                    const bottomSpacer = itemHeights.slice(rangeEnd).reduce((a, b) => a + b, 0)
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
                            <ul className="overflow-hidden rounded-lg border border-border bg-surface-raised p-1">
                                {topSpacer > 0 ? (
                                    <li aria-hidden="true" style={{ height: topSpacer }} />
                                ) : null}
                                {section.items
                                    .slice(rangeStart, rangeEnd)
                                    .map(item => renderItem(section, item))}
                                {bottomSpacer > 0 ? (
                                    <li aria-hidden="true" style={{ height: bottomSpacer }} />
                                ) : null}
                            </ul>
                        </section>
                    )
                })}
            </div>
        </TooltipProvider>
    )
}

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
    return formatProjectTime(time, timeZone, locale, { weekday: timeStyle === 'weekday' })
}

/**
 * The states a row may still show as a word. The sections already carry the state of the work
 * they hold (Drafts, Published, Cancelled, or a time), so repeating "Scheduled" on every row is
 * one fact told twice and the loudest thing in a calm list (QA1B-1, ADR-103 §2). What a section
 * cannot carry stays: the work that waits for a person, and why.
 */
const attentionRowStates = new Set<QueueRowState>(['due', 'failed', 'ambiguous', 'review_required'])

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

const AgendaRow = memo(function AgendaRow({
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
}: {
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
}) {
    if (item.composerDraft !== undefined) {
        return (
            <ComposerDraftRow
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
            ? shortExcerpt(lead.sourceExcerpt, 140)
            : null
    const work = readOnly ? null : leadingWork(item.publications, duePublicationIds)
    const time = queueRowTimeLabel({ locale, time: item.time, timeStyle, timeZone })
    const browserSignedOut = item.publications.some(publication =>
        browserSignedOutPublicationIds?.has(publication.id)
    )
    const rowState = queueRowState(item.publications, duePublicationIds)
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
    return (
        <li
            data-publication-selection-card="true"
            data-publication-selection-active={selected || undefined}
            data-queue-post-group={view === 'posts' ? item.postId : undefined}
            data-queue-row={view === 'posts' ? 'post' : 'channel'}
            data-queue-row-key={item.key}
            data-queue-row-state={rowState ?? undefined}
            className={cn(
                // Audit Q2: one line on a page and two on a phone, each opening the item.
                // The excerpt moved into the title's tooltip, so the list shows about twice
                // the work per screen instead of repeating a sentence per row.
                'group/row relative grid min-h-11 min-w-0 items-center gap-x-2 gap-y-1 rounded-md px-2 py-1 transition-colors hover:bg-surface-hover',
                'grid-cols-[auto_minmax(0,1fr)_auto_auto] [grid-template-areas:"check_main_chip_menu""check_meta_meta_work"]',
                'page-sm:flex page-sm:items-center page-sm:gap-x-3',
                selected && 'bg-primary/[0.07]'
            )}>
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
            <div className="flex min-w-0 items-center gap-2 [grid-area:meta] page-sm:contents">
                <Tooltip disabled={!time}>
                    <TooltipTrigger
                        render={
                            <span
                                className={cn(
                                    // The title link stretches an overlay across the row, so
                                    // the time lifts above it to keep its own tooltip.
                                    'relative z-10 min-w-0 shrink-0 truncate text-xs tabular-nums text-muted-foreground page-sm:w-[11.5rem] page-sm:text-sm',
                                    item.attention && 'text-state-attention'
                                )}
                            />
                        }>
                        {time}
                    </TooltipTrigger>
                    <TooltipContent>{time}</TooltipContent>
                </Tooltip>
                {/* A page gives the cover a fixed slot, empty when the post has no media,
                    so the title column starts at one x on every row (QA batch C follow-up). */}
                <div
                    className={cn(
                        'shrink-0 page-sm:block page-sm:size-8',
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
            </div>
            <div className="flex min-w-0 items-baseline gap-2 [grid-area:main] page-sm:min-w-0 page-sm:flex-1">
                <Tooltip>
                    <TooltipTrigger
                        render={
                            <Link
                                {...linkProps}
                                data-queue-row-link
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
                        className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground page-sm:block"
                        data-queue-row-excerpt="true">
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
            <div className="relative z-10 flex min-w-0 items-center justify-end gap-1.5 [grid-area:chip] page-sm:min-w-[7.5rem]">
                {browserSignedOut ? (
                    // The chip carries the fact, the tooltip the next step (ADR-103 §1).
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                <StatusText
                                    tone="attention"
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
                {rowState === null || !attentionRowStates.has(rowState) ? null : (
                    <span data-queue-state-chip="true">
                        {rowState === 'review_required' ? (
                            <StatusText tone="attention" variant="chip">
                                <span data-publication-review-required="true">
                                    {m.editor_target_review_required()}
                                </span>
                            </StatusText>
                        ) : (
                            <PublicationStatus
                                due={rowState === 'due'}
                                state={rowState === 'due' ? lead.state : rowState}
                                variant="chip"
                            />
                        )}
                    </span>
                )}
            </div>
            <div className="relative z-10 flex items-center justify-end [grid-area:menu]">
                <RowMenu
                    actions={actions}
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
        </li>
    )
})

/**
 * The author's unfinished composer draft (PUB-10): one row like any draft, opening the
 * composer, which restores the saved server draft. It carries the same checkbox
 * and menu as a saved draft (verify-01): the checkbox joins the selection and
 * the menu discards the server recovery point.
 */
function ComposerDraftRow({
    actions,
    channelsById,
    composerDraft,
    locale,
    onToggleComposerDraft,
    readOnly,
    selected,
    timeZone,
    view,
}: {
    readonly actions: QueueAgendaActions
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly composerDraft: NonNullable<AgendaItem['composerDraft']>
    readonly locale: string
    readonly onToggleComposerDraft?: (selected: boolean) => void
    readonly readOnly: boolean
    readonly selected: boolean
    readonly timeZone: string
    readonly view: 'posts' | 'queue'
}) {
    const title = composerDraft.title
    const channels = composerDraft.channelIds
        .map(channelId => channelsById.get(channelId))
        .filter(channel => channel !== undefined)
    return (
        <li
            data-queue-row="composer-draft"
            data-publication-selection-active={selected || undefined}
            className={cn(
                'group/row relative grid min-h-11 min-w-0 items-center gap-x-2 gap-y-1 rounded-md px-2 py-1 transition-colors hover:bg-surface-hover',
                'grid-cols-[auto_minmax(0,1fr)_auto_auto] [grid-template-areas:"check_main_chip_menu""check_meta_meta_work"]',
                'page-sm:flex page-sm:items-center page-sm:gap-x-3',
                selected && 'bg-primary/[0.07]'
            )}>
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
            <div className="flex min-w-0 items-center gap-2 [grid-area:meta] page-sm:contents">
                <span className="min-w-0 shrink-0 truncate text-xs tabular-nums text-muted-foreground page-sm:w-[11.5rem] page-sm:text-sm">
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
                        className="hidden shrink-0 page-sm:block page-sm:size-8"
                    />
                )}
                <div
                    className="flex min-w-0 items-center gap-2 page-sm:w-52 page-sm:shrink-0"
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
                                    'min-w-0 truncate text-sm text-muted-foreground page-sm:max-w-40',
                                    view === 'posts' && 'hidden page-sm:block'
                                )}>
                                {channel.name}
                            </span>
                        </span>
                    ))}
                </div>
            </div>
            <div className="min-w-0 [grid-area:main] page-sm:min-w-0 page-sm:flex-1">
                <Tooltip>
                    <TooltipTrigger
                        render={
                            <Link
                                to="/dashboard/projects/$projectId/publications/new"
                                params={{ projectId: composerDraft.projectId }}
                                search={{ date: undefined }}
                                data-queue-row-link
                                className="block truncate text-sm font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring/50"
                            />
                        }>
                        {title}
                    </TooltipTrigger>
                    <TooltipContent>{title}</TooltipContent>
                </Tooltip>
            </div>
            {/* The Drafts section already says this row is a draft (QA1B-1). */}
            <div className="relative z-10 flex min-w-0 items-center justify-end gap-1.5 [grid-area:chip] page-sm:min-w-[7.5rem]" />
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
        </li>
    )
}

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
                withName ? 'page-sm:w-52 page-sm:shrink-0' : 'page-sm:w-[8.75rem] page-sm:shrink-0'
            )}
            data-queue-channels>
            {/* The state dot hangs 8 px past its mark, so the marks keep a gap that a dot
                cannot cross: four channels read as four marks, never as a smudge (QA2A-22). */}
            <div className="flex min-w-0 items-center gap-3.5">
                {shown.map(publication => {
                    const due = duePublicationIds.has(publication.id)
                    // The mark names the state and its time; the attention colour marks the
                    // work that waits for a person. The delivery mode stays in the composer.
                    const state = publicationStateLabel(publication.state)
                    const when = deliveredAt(publication)
                    const label = [
                        publication.channelName,
                        state,
                        when === null ? null : formatSchedule(when, timeZone, locale),
                    ]
                        .filter(Boolean)
                        .join(' · ')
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
                                        </span>
                                        {withName ? (
                                            <span className="min-w-0 truncate text-sm text-muted-foreground page-sm:max-w-56">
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
                    +{publications.length - shown.length}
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
        kind === 'publish' ? m.publication_record_published() : m.publication_retry_delivery()
    return (
        <Button
            data-publication-action={kind === 'publish' ? 'record-published' : 'retry'}
            // A row of several channels names the one this acts on (audit Q4): the same verb
            // on four channels must not pick one silently. A phone shows the mark instead.
            aria-label={many ? `${label} · ${publication.channelName}` : undefined}
            disabled={pending}
            onClick={() => void handler(publication.id)}
            size="sm"
            variant="secondary"
            className="max-page-sm:px-2">
            {many && channel ? (
                <ChannelAvatar channel={channel} size="xs" className="rounded-full" />
            ) : kind === 'publish' ? (
                <CheckIcon aria-hidden="true" />
            ) : (
                <RestartIcon aria-hidden="true" />
            )}
            <span>{label}</span>
            {many ? (
                <span className="hidden max-w-40 truncate align-middle page-sm:inline-block">
                    {' · '}
                    {publication.channelName}
                </span>
            ) : null}
        </Button>
    )
}

function RowMenu({
    actions,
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
    const first = item.publications[0]!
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
                        actions.onPublish!(confirmPublication.id, externalUrl)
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
                    {m.publication_retry_delivery()}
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
