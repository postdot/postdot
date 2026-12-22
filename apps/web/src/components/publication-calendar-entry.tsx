import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuTrigger,
} from '@postdot/ui/components/context-menu'
import { DropdownMenuItem, DropdownMenuSeparator } from '@postdot/ui/components/dropdown-menu'
import { cn } from '@postdot/ui/lib/utils'
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { ChecklistMinimalisticIcon } from '@solar-icons/react/linear/checklist-minimalistic'
import { ClipboardCheckIcon } from '@solar-icons/react/linear/clipboard-check'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import type { ReactNode } from 'react'

import {
    PublicationRecurrenceMark,
    PublicationStatus,
    formatSchedule,
    publicationStateLabel,
} from '@/components/dashboard-publication-parts'
import { ChannelAvatar } from '@/components/identity-visuals'
import type { Channel, PublicationSummary } from '@/lib/api'
import { formatProjectTime } from '@/lib/date-time'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import {
    canRecordManualPublication,
    manualPublicationTimestamps,
    showsBothManualTimes,
} from '@/lib/publication-lifecycle'
import * as m from '@/paraglide/messages.js'

type ChannelIdentity = Pick<Channel, 'id' | 'name' | 'profileId'>

type EntryStatus = 'failed' | 'due' | 'published'

/**
 * The one state of an entry worth marking, most urgent first. Scheduled is the norm and
 * gets no mark; a mixed entry shows what needs the person first.
 */
export function calendarEntryStatus(
    publications: readonly PublicationSummary[],
    duePublicationIds: ReadonlySet<string>
): EntryStatus | null {
    if (publications.some(item => item.state === 'failed' || item.state === 'ambiguous'))
        return 'failed'
    if (publications.some(item => duePublicationIds.has(item.id))) return 'due'
    if (publications.length > 0 && publications.every(item => item.state === 'published'))
        return 'published'
    return null
}

/**
 * RC-080: whether an entry still waits for a confirmation. Any planned channel marks the
 * whole entry, the same rule the queue row uses (QA N3): confirming one of four leaves the
 * post Planned. The mark is the quiet dashed outline, not a state word.
 */
export function calendarEntryPlanned(publications: readonly PublicationSummary[]): boolean {
    return publications.some(item => item.state === 'planned')
}

function entryStatusLabel(status: EntryStatus, publications: readonly PublicationSummary[]) {
    // A due entry is a scheduled one whose time has come: the mark keeps the state word and
    // takes the attention colour, so the calendar never calls a delivery mode a state (audit).
    if (status === 'due') return publicationStateLabel('scheduled')
    if (status === 'published') return publicationStateLabel('published')
    return publications.some(item => item.state === 'failed')
        ? publicationStateLabel('failed')
        : publicationStateLabel('ambiguous')
}

/**
 * A state mark that says what it means: an icon in the state colour with its word for
 * assistive technology. The hover card spells the state out per channel.
 */
export function CalendarStatusGlyph({
    className,
    publications,
    status,
}: {
    readonly className?: string
    readonly publications: readonly PublicationSummary[]
    readonly status: EntryStatus | null
}) {
    const recurring = publications.find(item => item.recurrence?.active) ?? null
    if (status === null && recurring === null) return null
    const Icon =
        status === 'failed' ? DangerTriangleIcon : status === 'due' ? ClipboardCheckIcon : CheckIcon
    return (
        <span
            className={cn('inline-flex shrink-0 items-center gap-1', className)}
            data-calendar-entry-status={status ?? undefined}>
            {status === null ? null : (
                <span
                    className={cn(
                        'inline-flex shrink-0 items-center',
                        status === 'failed' && 'text-state-failed',
                        status === 'due' && 'text-state-attention',
                        status === 'published' && 'text-state-published'
                    )}>
                    <Icon aria-hidden="true" className="size-3.5" />
                    <span className="sr-only">{entryStatusLabel(status, publications)}</span>
                </span>
            )}
            {recurring === null ? null : <PublicationRecurrenceMark publication={recurring} />}
        </span>
    )
}

/** Hover card of a calendar entry: the post, then each channel with its time and state. */
export function PublicationHoverCard({
    channelsById,
    duePublicationIds,
    locale,
    publications,
    timeZone,
}: {
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly duePublicationIds: ReadonlySet<string>
    readonly locale: string
    readonly publications: readonly PublicationSummary[]
    readonly timeZone: string
}) {
    const lead = publications[0]
    if (lead === undefined) return null
    return (
        <div className="grid gap-2.5" data-calendar-hover-card="true">
            <p className="line-clamp-2 text-sm font-medium break-words" dir="auto">
                {publicationIdentityLabel(lead)}
            </p>
            <ul className="grid gap-1.5">
                {publications.map(item => {
                    const due = duePublicationIds.has(item.id)
                    const manualTimes = manualPublicationTimestamps(item)
                    return (
                        <li className="flex min-w-0 items-center gap-2 text-xs" key={item.id}>
                            <ChannelAvatar
                                channel={
                                    channelsById.get(item.channelId) ?? {
                                        id: item.channelId,
                                        name: item.channelName,
                                        profileId: '',
                                    }
                                }
                                size="xs"
                            />
                            <span className="min-w-0 flex-1 truncate" dir="auto">
                                {item.channelName}
                            </span>
                            <span className="flex shrink-0 flex-col items-end text-right leading-tight tabular-nums text-muted-foreground">
                                {showsBothManualTimes(manualTimes) ? (
                                    <>
                                        <span>
                                            {m.publication_scheduled_for({
                                                date: formatSchedule(
                                                    manualTimes.scheduledFor,
                                                    timeZone,
                                                    locale
                                                ),
                                            })}
                                        </span>
                                        <span>
                                            {m.publication_marked_published_at({
                                                date: formatSchedule(
                                                    manualTimes.markedPublishedAt,
                                                    timeZone,
                                                    locale
                                                ),
                                            })}
                                        </span>
                                    </>
                                ) : (
                                    <span>
                                        {item.scheduledAt === null
                                            ? null
                                            : formatProjectTime(item.scheduledAt, timeZone, locale)}
                                    </span>
                                )}
                                {due && item.deliveryMode === 'manual' ? (
                                    <span
                                        className="text-state-attention"
                                        data-calendar-confirmation-pending="true">
                                        {m.publication_confirmation_pending_past_due()}
                                    </span>
                                ) : null}
                            </span>
                            <PublicationStatus due={due} state={item.state} />
                            <PublicationRecurrenceMark publication={item} />
                        </li>
                    )
                })}
            </ul>
            <p className="text-[0.6875rem] text-muted-foreground">{m.calendar_entry_hint()}</p>
        </div>
    )
}

/**
 * Right-click menu of a calendar entry. Viewers get consultation only; state changes
 * stay one per channel so the person knows exactly what each item acts on.
 */
export function PublicationEntryMenu({
    children,
    duePublicationIds,
    onConfirmPlanned,
    onMarkPublished,
    onMoveTo,
    onOpen,
    onPreview,
    onRetry,
    onSelect,
    pending,
    publications,
    readOnly,
}: {
    readonly children: ReactNode
    readonly duePublicationIds: ReadonlySet<string>
    /** Confirms one planned channel, promoting it to scheduled. */
    readonly onConfirmPlanned: (publication: PublicationSummary) => void
    readonly onMarkPublished: (publicationId: string) => void
    /** The keyboard path to a calendar move; absent keeps the menu as it was. */
    readonly onMoveTo?: (publications: readonly PublicationSummary[]) => void
    readonly onOpen: (publicationId: string) => void
    readonly onPreview: (publicationId: string) => void
    readonly onRetry: (publicationId: string) => void
    readonly onSelect: (publicationIds: readonly string[]) => void
    readonly pending: boolean
    readonly publications: readonly PublicationSummary[]
    readonly readOnly: boolean
}) {
    const lead = publications[0]
    if (lead === undefined) return children
    // Mark published is offered for every manual channel that can record it, due or
    // merely scheduled: the queue menu offers it there too (PUB-17).
    const due = readOnly
        ? []
        : publications.filter(
              item => duePublicationIds.has(item.id) || canRecordManualPublication(item)
          )
    const failed = readOnly ? [] : publications.filter(item => item.state === 'failed')
    // RC-080: the entry menu offers the confirmation a planned channel waits for, the same
    // word the queue row menu uses; several planned channels confirm in one step.
    const planned = readOnly ? [] : publications.filter(item => item.state === 'planned')
    const several = publications.length > 1
    // Only work still waiting for its time can move; the rest keeps its time.
    const movable =
        onMoveTo !== undefined &&
        !readOnly &&
        publications.every(
            publication =>
                (publication.state === 'scheduled' || publication.state === 'planned') &&
                publication.scheduledAt !== null
        )
    return (
        <ContextMenu>
            {/* A span: the trigger sits inside the entry's button. */}
            <ContextMenuTrigger
                className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch"
                render={<span />}
                data-calendar-entry-menu="true">
                {children}
            </ContextMenuTrigger>
            <ContextMenuContent>
                <DropdownMenuItem onClick={() => onPreview(lead.id)}>
                    <EyeIcon aria-hidden="true" />
                    {m.calendar_menu_preview()}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onOpen(lead.id)}>
                    <ArrowRightUpIcon aria-hidden="true" />
                    {m.post_view()}
                </DropdownMenuItem>
                {due.length > 0 || failed.length > 0 || planned.length > 0 ? (
                    <DropdownMenuSeparator />
                ) : null}
                {due.map(item => (
                    <DropdownMenuItem
                        disabled={pending}
                        key={`publish:${item.id}`}
                        onClick={() => onMarkPublished(item.id)}>
                        <ClipboardCheckIcon aria-hidden="true" />
                        {several
                            ? m.calendar_menu_mark_published_on({ channel: item.channelName })
                            : m.publication_outcome_mark_published()}
                    </DropdownMenuItem>
                ))}
                {failed.map(item => (
                    <DropdownMenuItem
                        disabled={pending}
                        key={`retry:${item.id}`}
                        onClick={() => onRetry(item.id)}>
                        <RestartIcon aria-hidden="true" />
                        {several
                            ? m.calendar_menu_retry_on({ channel: item.channelName })
                            : m.common_retry()}
                    </DropdownMenuItem>
                ))}
                {planned.length === 1 ? (
                    <DropdownMenuItem
                        disabled={pending}
                        data-calendar-entry-confirm="true"
                        onClick={() => onConfirmPlanned(planned[0]!)}>
                        <CheckIcon aria-hidden="true" />
                        {m.publication_confirm_schedule()}
                    </DropdownMenuItem>
                ) : null}
                {planned.length > 1 ? (
                    <DropdownMenuItem
                        disabled={pending}
                        data-calendar-entry-confirm="true"
                        onClick={() => planned.forEach(item => onConfirmPlanned(item))}>
                        <CheckIcon aria-hidden="true" />
                        {m.publication_confirm_all()}
                    </DropdownMenuItem>
                ) : null}
                {movable ? (
                    <DropdownMenuItem
                        onClick={event => {
                            // The menu portals out of the chip button, but the
                            // click still bubbles to it in the React tree and
                            // would open the preview on top of this dialog.
                            event.stopPropagation()
                            onMoveTo(publications)
                        }}>
                        <ArrowRightIcon aria-hidden="true" />
                        {m.calendar_move_to_label()}
                    </DropdownMenuItem>
                ) : null}
                {readOnly ? null : (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            onClick={() => onSelect(publications.map(item => item.id))}>
                            <ChecklistMinimalisticIcon aria-hidden="true" />
                            {m.calendar_select()}
                        </DropdownMenuItem>
                    </>
                )}
            </ContextMenuContent>
        </ContextMenu>
    )
}
