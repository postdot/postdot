import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import type { Channel, PublicationSummary } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { formatNumber } from '@/lib/format'
import { isRtlLocale } from '@/lib/locale-direction'
import type { PublicationCalendarView } from '@/lib/publication-calendar-events'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import * as m from '@/paraglide/messages.js'

/**
 * The overview's status line: what goes out next, then the few numbers that
 * ask for a decision. Each number opens the queue on the matching work.
 */
export function PublicationSummaryBar({
    ariaLabel,
    calendarDate,
    calendarView,
    confirmationPendingCount = 0,
    failedCount,
    locale,
    nextChannel,
    nextPublication,
    projectId,
    scheduledCount,
    timeZone,
    unscheduledCount,
}: {
    readonly ariaLabel: string
    /** Where "back" should return to: this overview, at this date and view (PUB-14). */
    readonly calendarDate?: string
    readonly calendarView?: PublicationCalendarView
    /** Past-due manual confirmations (issue #646): counted apart from upcoming Scheduled. */
    readonly confirmationPendingCount?: number
    readonly failedCount: number
    readonly locale: string
    readonly nextChannel: Pick<Channel, 'id' | 'name' | 'profileId'> | null
    readonly nextPublication: PublicationSummary | null
    readonly projectId: string
    readonly scheduledCount: number
    readonly timeZone: string
    readonly unscheduledCount: number
}) {
    const nextLabel = nextPublication === null ? '' : publicationIdentityLabel(nextPublication)
    return (
        <section
            aria-label={ariaLabel}
            data-overview-status="true"
            className="flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-md bg-surface-raised px-4 py-3">
            {nextPublication !== null ? (
                // No `min-w-0` on the link: its minimum is the label, mark and time, so the
                // figures wrap onto their own line before anything is drawn over them.
                <Link
                    className="flex max-w-full flex-[1_1_16rem] items-center gap-3 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    params={{ projectId, publicationId: nextPublication.id }}
                    search={{ from: 'calendar', date: calendarDate, view: calendarView }}
                    to="/dashboard/projects/$projectId/publications/$publicationId">
                    <span className="shrink-0 text-xs text-muted-foreground" data-summary-item>
                        {m.overview_widget_next()}
                    </span>
                    {nextChannel ? (
                        <ChannelAvatar channel={nextChannel} size="xs" className="shrink-0" />
                    ) : null}
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                <span
                                    className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
                                    data-summary-item
                                    dir="auto"
                                />
                            }>
                            {nextLabel}
                        </TooltipTrigger>
                        <TooltipContent>{nextLabel}</TooltipContent>
                    </Tooltip>
                    <span
                        className="shrink-0 whitespace-nowrap text-xs text-muted-foreground"
                        data-summary-item>
                        {/* The page names the project zone once, beside its title. */}
                        {formatProjectDateTime(
                            nextPublication.scheduledAt,
                            timeZone,
                            locale,
                            undefined,
                            timeZone
                        )}
                    </span>
                </Link>
            ) : (
                <p className="flex-1 text-sm text-muted-foreground">
                    {m.overview_status_nothing_next()}
                </p>
            )}
            <div className="flex max-w-full flex-wrap items-center gap-x-5 gap-y-1">
                {scheduledCount > 0 ? (
                    <StatusFigure
                        count={scheduledCount}
                        filter="scheduled"
                        label={m.overview_status_scheduled({ count: scheduledCount })}
                        locale={locale}
                        projectId={projectId}
                    />
                ) : null}
                {confirmationPendingCount > 0 ? (
                    <StatusFigure
                        count={confirmationPendingCount}
                        filter="attention"
                        label={m.overview_status_confirmation_pending({
                            count: confirmationPendingCount,
                        })}
                        locale={locale}
                        projectId={projectId}
                        tone="text-state-attention"
                    />
                ) : null}
                {unscheduledCount > 0 ? (
                    <StatusFigure
                        count={unscheduledCount}
                        filter="draft"
                        label={m.overview_status_unscheduled({ count: unscheduledCount })}
                        locale={locale}
                        projectId={projectId}
                    />
                ) : null}
                {failedCount > 0 ? (
                    <StatusFigure
                        count={failedCount}
                        filter="attention"
                        label={m.overview_status_failed({ count: failedCount })}
                        locale={locale}
                        projectId={projectId}
                        tone="text-state-failed"
                    />
                ) : null}
            </div>
        </section>
    )
}

function StatusFigure({
    count,
    filter,
    label,
    locale,
    projectId,
    tone,
}: {
    readonly count: number
    readonly filter: 'attention' | 'draft' | 'scheduled'
    readonly label: ReactNode
    readonly locale: string
    readonly projectId: string
    readonly tone?: string
}) {
    return (
        <Link
            className="flex items-baseline gap-1.5 rounded-sm text-xs whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            data-summary-item
            params={{ projectId }}
            search={{ filter, sort: undefined, tagIds: undefined }}
            to="/dashboard/projects/$projectId/queue">
            {/* Arabic, Persian and Urdu read a count before the state it counts, so the figure
                leads there and the agreeing words follow it (QA 0.8.0 P6). */}
            {isRtlLocale(locale) ? (
                <>
                    <strong
                        className={`font-heading text-sm font-semibold tabular-nums ${tone ?? 'text-foreground'}`}>
                        {formatNumber(count, locale)}
                    </strong>
                    {label}
                </>
            ) : (
                <>
                    {label}
                    <strong
                        className={`font-heading text-sm font-semibold tabular-nums ${tone ?? 'text-foreground'}`}>
                        {formatNumber(count, locale)}
                    </strong>
                </>
            )}
        </Link>
    )
}
