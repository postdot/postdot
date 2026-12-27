import { isLatePost } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Textarea } from '@postdot/ui/components/textarea'
import { toast } from '@postdot/ui/components/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import { ChatDotsIcon } from '@solar-icons/react/linear/chat-dots'
import { ClipboardCheckIcon } from '@solar-icons/react/linear/clipboard-check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { RepeatIcon } from '@solar-icons/react/linear/repeat'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { Link } from '@tanstack/react-router'
import { lazy, Suspense, useRef, useState, type ReactNode } from 'react'

import { StatusText, type StatusTone } from '@/components/status-text'
import { api, type Channel, type PublicationSummary } from '@/lib/api'
import { copyToClipboard } from '@/lib/clipboard'
import { useOptionalProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import { recurrenceCadenceSummary } from '@/lib/recurrence'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'
import { providerMeta } from '@/providers/meta'

import { ChannelAvatar } from './identity-visuals'
import { CopyButton } from './secret-box'

export type PublicationState = PublicationSummary['state']

/**
 * Copies a publication's Studio link, or opens a dialog with the link selected when the
 * browser refuses the clipboard. Returns the action and the dialog to render beside it.
 */
export function useCopyPublicationLink(): [
    (publication: Pick<PublicationSummary, 'id' | 'projectId'>) => void,
    ReactNode,
] {
    const [fallbackUrl, setFallbackUrl] = useState<string | null>(null)
    const input = useRef<HTMLTextAreaElement>(null)
    async function copy(publication: Pick<PublicationSummary, 'id' | 'projectId'>) {
        const url = new URL(
            `/dashboard/projects/${encodeURIComponent(publication.projectId)}/publications/${encodeURIComponent(publication.id)}`,
            window.location.origin
        ).href
        if (await copyToClipboard(url))
            toast.add({ title: m.publication_link_copied(), type: 'success' })
        else setFallbackUrl(url)
    }
    const element = (
        <Dialog
            open={fallbackUrl !== null}
            onOpenChange={open => {
                if (!open) setFallbackUrl(null)
            }}>
            <DialogContent initialFocus={input}>
                <DialogHeader>
                    <DialogTitle>{m.publication_copy_link()}</DialogTitle>
                    <DialogDescription>{m.publication_link_manual_copy()}</DialogDescription>
                </DialogHeader>
                {/* The whole address stays readable: a one-line field hid all but its tail (PUB-08). */}
                <Textarea
                    aria-label={m.publication_link_label()}
                    className="break-all"
                    onFocus={event => event.currentTarget.select()}
                    readOnly
                    ref={input}
                    rows={3}
                    value={fallbackUrl ?? ''}
                />
                <DialogFooter className="flex-wrap items-center">
                    {/* The shared copy pattern (PUB-08): success flips the button, failure
                        says so here instead of failing silently behind a refused clipboard. */}
                    <CopyButton
                        key={fallbackUrl ?? ''}
                        text={fallbackUrl ?? ''}
                        variant="outline"
                        label={m.publication_copy_link()}
                        copiedLabel={m.publication_link_copied()}
                    />
                    <DialogClose render={<Button type="button" variant="outline" />}>
                        {m.common_close()}
                    </DialogClose>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
    return [publication => void copy(publication), element]
}

export function PublicationRowMenu({
    dangerItems,
    items,
    label,
    publication,
    pending,
    onDeleteDraft,
    onDuplicateDraft,
    onOpenChange,
}: {
    /** Further actions of the surface, after the link. */
    readonly items?: ReactNode
    /** Actions that stop or undo something, after a separator. */
    readonly dangerItems?: ReactNode
    /** The menu's name when it belongs to something narrower than the post, like a channel. */
    readonly label?: string
    readonly publication: PublicationSummary
    readonly pending: boolean
    readonly onDeleteDraft?: (publication: PublicationSummary) => void
    readonly onDuplicateDraft?: (publicationId: string) => void
    readonly onOpenChange?: (open: boolean) => void
}) {
    const [copyLink, copyDialog] = useCopyPublicationLink()
    const isDraft = publication.state === 'draft'
    return (
        <>
            <DropdownMenu modal={false} onOpenChange={open => onOpenChange?.(open)}>
                <DropdownMenuTrigger
                    render={
                        <IconButton
                            label={
                                label ??
                                (isDraft ? m.queue_draft_actions() : m.queue_bulk_actions())
                            }
                            data-publication-draft-actions={isDraft ? 'true' : undefined}
                            data-publication-row-actions="true"
                            disabled={pending}
                            size="icon-sm"
                            type="button"
                            variant="ghost">
                            <MenuDotsVerticalIcon aria-hidden="true" />
                        </IconButton>
                    }
                />
                <DropdownMenuContent align="end" className="min-w-40">
                    <DropdownMenuItem onClick={() => copyLink(publication)}>
                        <LinkIcon aria-hidden="true" />
                        {m.publication_copy_link()}
                    </DropdownMenuItem>
                    {items}
                    {isDraft && onDuplicateDraft ? (
                        <DropdownMenuItem
                            disabled={pending}
                            onClick={() => onDuplicateDraft(publication.id)}>
                            <CopyIcon aria-hidden="true" />
                            {m.queue_duplicate_draft()}
                        </DropdownMenuItem>
                    ) : null}
                    {dangerItems || (isDraft && onDeleteDraft) ? <DropdownMenuSeparator /> : null}
                    {dangerItems}
                    {isDraft && onDeleteDraft ? (
                        <>
                            <DropdownMenuItem
                                disabled={pending}
                                onClick={() => onDeleteDraft(publication)}
                                variant="destructive">
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {m.queue_delete_draft()}
                            </DropdownMenuItem>
                        </>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>
            {copyDialog}
        </>
    )
}

export function SelectionCheckbox({
    checked,
    className,
    dataPublicationSelectionToggle = false,
    dataQueueSelectAll = false,
    disabled = false,
    indeterminate = false,
    label,
    onChange,
}: {
    readonly checked: boolean
    readonly className?: string
    readonly dataPublicationSelectionToggle?: boolean
    readonly dataQueueSelectAll?: boolean
    readonly disabled?: boolean
    readonly indeterminate?: boolean
    readonly label: string
    readonly onChange: (checked: boolean) => void
}) {
    return (
        <Checkbox
            aria-label={label}
            checked={checked}
            className={cn('size-5', className)}
            data-publication-selection-toggle={dataPublicationSelectionToggle ? 'true' : undefined}
            data-queue-select-all={dataQueueSelectAll ? 'true' : undefined}
            disabled={disabled}
            indeterminate={indeterminate}
            onCheckedChange={onChange}
        />
    )
}

export function PublicationRow({
    action,
    channelIdentity,
    due = false,
    publication,
    sharedColumns = false,
    selectionEnabled = false,
    showCreationDate = false,
    showIdentity = true,
    timeZone,
}: {
    readonly sharedColumns?: boolean
    readonly selectionEnabled?: boolean
    readonly action?: ReactNode
    readonly channelIdentity?: Pick<Channel, 'id' | 'name' | 'profileId'>
    readonly due?: boolean
    readonly publication: PublicationSummary
    readonly showIdentity?: boolean
    readonly showCreationDate?: boolean
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    // ADR-103 §3: every listed publication shows its channel's mark.
    const dashboard = useOptionalProjectDashboard()
    const channel = channelIdentity ??
        dashboard?.channels.find(item => item.id === publication.channelId) ?? {
            id: publication.channelId,
            name: publication.channelName,
            profileId: '',
        }
    const identityLabel = publicationIdentityLabel(publication)
    const createdAt = normalizePublicationTimestamp(publication.createdAt)
    const lastEditedAt =
        normalizePublicationTimestamp(publication.lastEditedAt) ??
        normalizePublicationTimestamp(publication.updatedAt) ??
        createdAt
    return (
        <div
            className={cn(
                // Q2/Q6: one dense line on desktop, two at most on a phone with actions beside.
                'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 px-2 py-2 page-sm:px-3',
                sharedColumns && 'page-lg:contents',
                action && !sharedColumns
                    ? 'page-lg:grid-cols-[minmax(11rem,0.85fr)_minmax(0,1fr)_auto] page-lg:items-center page-lg:gap-7'
                    : ''
            )}>
            <Link
                to="/dashboard/projects/$projectId/publications/$publicationId"
                params={{
                    projectId: publication.projectId,
                    publicationId: publication.id,
                }}
                data-publication-edit-link="true"
                className={cn(
                    'col-start-1 row-start-1 group min-w-0',
                    sharedColumns &&
                        (selectionEnabled ? 'page-lg:col-start-2' : 'page-lg:col-start-1'),
                    sharedColumns
                        ? 'page-lg:col-span-2 page-lg:grid page-lg:grid-cols-subgrid page-lg:items-center page-lg:gap-7'
                        : action
                          ? 'page-lg:col-span-2 page-lg:grid page-lg:grid-cols-[minmax(11rem,0.85fr)_minmax(0,1fr)] page-lg:items-center page-lg:gap-7'
                          : ''
                )}>
                {showIdentity ? (
                    <div className="flex min-w-0 items-start gap-2">
                        {publication.mediaCount > 0 ? (
                            <PublicationMediaThumbnail publication={publication} />
                        ) : null}
                        <div className="min-w-0">
                            <Tooltip>
                                <TooltipTrigger
                                    render={
                                        <h2 className="truncate text-sm font-medium" dir="auto">
                                            {identityLabel}
                                        </h2>
                                    }
                                />
                                <TooltipContent>{identityLabel}</TooltipContent>
                            </Tooltip>
                        </div>
                    </div>
                ) : (
                    // The group or page already shows the post; assistive tech still needs it.
                    <span className="sr-only">{identityLabel}, </span>
                )}
                <div className={cn('min-w-0', !showIdentity && 'page-lg:col-span-2')}>
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="inline-flex min-w-0 max-w-full items-center gap-2">
                            <ChannelAvatar channel={channel} size="xs" className="size-5" />
                            <Tooltip>
                                <TooltipTrigger
                                    render={
                                        <span
                                            className="min-w-0 truncate text-sm font-medium"
                                            dir="auto">
                                            {publication.channelName}
                                        </span>
                                    }
                                />
                                <TooltipContent>{publication.channelName}</TooltipContent>
                            </Tooltip>
                        </span>
                        {due ? (
                            <PublicationDueIndicator />
                        ) : (
                            <PublicationStatus
                                late={isLatePost(publication)}
                                state={publication.state}
                            />
                        )}
                        <PublicationRecurrenceMark publication={publication} />
                        {publication.unresolvedCommentCount > 0 ? (
                            <span
                                className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                                aria-label={m.post_comment_unresolved_count({
                                    count: publication.unresolvedCommentCount,
                                })}>
                                <ChatDotsIcon aria-hidden="true" className="size-3.5" />
                                <span aria-hidden="true" className="tabular-nums">
                                    {formatMessageNumber(
                                        publication.unresolvedCommentCount,
                                        locale
                                    )}
                                </span>
                            </span>
                        ) : null}
                        {/* D9: published work shows when it went out, not when it was planned. */}
                        {!showCreationDate &&
                        (publication.publishedAt ?? publication.scheduledAt) !== null ? (
                            <span className="text-xs tabular-nums text-muted-foreground">
                                {formatSchedule(
                                    publication.state === 'published'
                                        ? (publication.publishedAt ?? publication.scheduledAt)
                                        : publication.scheduledAt,
                                    timeZone,
                                    locale
                                )}
                            </span>
                        ) : null}
                        {publication.draftReviewState === 'review_required' ? (
                            <span
                                data-publication-review-required="true"
                                className="text-xs font-medium text-state-attention">
                                {m.editor_target_review_required()}
                            </span>
                        ) : null}
                    </div>
                    {showCreationDate ? (
                        <p
                            className={cn(
                                'mt-1 text-xs leading-5 text-muted-foreground',
                                !showCreationDate && 'truncate'
                            )}>
                            {showCreationDate
                                ? m.publication_draft_dates({
                                      created: formatPublicationDateTime(
                                          createdAt,
                                          timeZone,
                                          locale
                                      ),
                                      edited: formatPublicationDateTime(
                                          lastEditedAt,
                                          timeZone,
                                          locale
                                      ),
                                  })
                                : formatSchedule(publication.scheduledAt, timeZone, locale)}
                        </p>
                    ) : null}
                </div>
            </Link>
            {action ? (
                <div
                    className={cn(
                        'col-start-2 row-start-1 flex min-w-0 items-center justify-end page-lg:col-start-3 page-lg:row-start-1 page-lg:w-auto',
                        sharedColumns && selectionEnabled && 'page-lg:col-start-4'
                    )}>
                    {action}
                </div>
            ) : null}
        </div>
    )
}

function normalizePublicationTimestamp(value: unknown): number | null {
    const timestamp = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(timestamp) ? timestamp : null
}

function formatPublicationDateTime(timestamp: number | null, timeZone: string, locale: string) {
    return timestamp === null ? '-' : formatProjectDateTime(timestamp, timeZone, locale)
}

function PublicationMediaThumbnail({ publication }: { readonly publication: PublicationSummary }) {
    const assetId = publication.mediaAssetIds?.[0]
    return (
        <span
            aria-hidden="true"
            className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-control text-muted-foreground">
            <GalleryIcon className="size-4" />
            {assetId ? (
                <img
                    alt=""
                    className="absolute size-9 rounded-md object-cover"
                    loading="lazy"
                    onError={event => {
                        event.currentTarget.style.display = 'none'
                    }}
                    src={api.mediaContentUrl(publication.projectId, assetId, 'thumbnail')}
                />
            ) : null}
        </span>
    )
}

function PublicationDueIndicator() {
    // Issue #646: the pending confirmation is visible words, not an icon a tooltip must
    // explain. It says confirmation is pending, never that the post is not live.
    return (
        <span
            className="inline-flex max-w-52 shrink-0 items-center gap-1 text-state-attention"
            data-publication-confirmation-pending="true">
            <ClipboardCheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate text-xs font-medium">
                {m.publication_confirmation_pending_past_due()}
            </span>
        </span>
    )
}

/**
 * One state word, in its state colour. A manual publication whose time has come says that its
 * confirmation is pending (issue #646): "Scheduled" is what everything else on the page is.
 */
// M3: the rolling word carries the Motion runtime and AnimatePresence, so it
// loads after first paint like the calendar settle ghost; until the chunk
// arrives the word swaps without the roll (the Suspense fallback is the plain
// mark, so nothing reflows either way).
const StatusWordRoll = lazy(() =>
    import('@/components/status-word-roll').then(module => ({
        default: module.StatusWordRoll,
    }))
)

export function PublicationStatus({
    due = false,
    late = false,
    state,
    variant,
    roll = false,
}: {
    readonly due?: boolean
    /** It missed its time and waits for a person: nothing went wrong on the platform. */
    readonly late?: boolean
    readonly state: PublicationState
    readonly variant?: 'text' | 'chip'
    /** M3: the word rolls into its slot when the state changes (queue rows). */
    readonly roll?: boolean
}) {
    useLanguage()
    const tone = due || late ? 'attention' : publicationStatusTone(state)
    const label = due ? dueStateLabel() : late ? m.post_late_label() : publicationStateLabel(state)
    if (roll) {
        return (
            <Suspense
                fallback={
                    <StatusText tone={tone} variant={variant}>
                        {label}
                    </StatusText>
                }>
                <StatusWordRoll word={label} tone={tone} variant={variant} />
            </Suspense>
        )
    }
    return (
        <StatusText tone={tone} variant={variant}>
            {label}
        </StatusText>
    )
}

/** Quiet repeat mark for a publication that republishes itself on a cadence. */
export function PublicationRecurrenceMark({
    publication,
    className,
}: {
    readonly publication: Pick<PublicationSummary, 'recurrence'>
    readonly className?: string
}) {
    const { locale } = useLanguage()
    const recurrence = publication.recurrence ?? null
    if (recurrence === null || !recurrence.active) return null
    const summary = recurrenceCadenceSummary(recurrence, locale, 'UTC')
    const label = recurrence.paused
        ? `${summary}. ${m.publication_recurrence_paused_label()}`
        : summary
    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <span
                        className={cn(
                            'inline-flex shrink-0 items-center text-muted-foreground',
                            className
                        )}
                        data-publication-recurrence-mark>
                        <RepeatIcon aria-hidden="true" className="size-3.5" />
                        {recurrence.paused ? (
                            <span className="ms-1 text-xs">
                                {m.publication_recurrence_paused_label()}
                            </span>
                        ) : (
                            <span className="sr-only">{label}</span>
                        )}
                    </span>
                }
            />
            <TooltipContent>{label}</TooltipContent>
        </Tooltip>
    )
}

export function publicationStatusTone(state: PublicationState): StatusTone {
    if (state === 'failed' || state === 'ambiguous') return 'critical'
    if (state === 'published') return 'positive'
    if (state === 'scheduled' || state === 'ready' || state === 'publishing') return 'progress'
    return 'neutral'
}

export function channelProfileLabel(profileId: string) {
    const provider = providerMeta(profileId)
    if (provider) return provider.profileLabel()
    if (profileId === 'manual-message') return m.channel_manual_profile()
    if (profileId === 'custom') return m.channel_custom_profile()
    return m.channel_profile()
}

export function formatSchedule(
    timestamp: number | null,
    timeZone = 'UTC',
    locale: string = getLocale()
) {
    return formatProjectDateTime(timestamp, timeZone, locale, m.publication_unscheduled())
}

/**
 * The one moment a publication shows (audit D9): published work says when it went out,
 * everything else says when it is planned. A quick manual publication keeps a planned time
 * in the past; showing it beside "Published" reads as if it went out then.
 */
export function publicationMoment(
    publication: Pick<PublicationSummary, 'publishedAt' | 'scheduledAt' | 'state'>
) {
    return publication.state === 'published'
        ? (publication.publishedAt ?? publication.scheduledAt)
        : publication.scheduledAt
}

/** The state of a manual publication whose time has come: it waits for a person. */
export function dueStateLabel() {
    return m.overview_status_confirmation_pending({ count: 1 })
}

export function publicationStateLabel(state: PublicationState) {
    if (state === 'planned') return m.publication_state_planned_label()
    if (state === 'scheduled') return m.publication_state_queued()
    if (state === 'ready') return m.publication_state_ready()
    if (state === 'publishing') return m.publication_state_publishing()
    if (state === 'published') return m.publication_state_published()
    if (state === 'failed') return m.publication_state_failed()
    if (state === 'ambiguous') return m.publication_state_needs_review()
    if (state === 'cancelled') return m.publication_state_cancelled()
    return m.publication_state_draft()
}
