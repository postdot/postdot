import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'

import { BackupAttentionRow, useFailingBackups } from '@/components/backup-attention'
import { ResourceAvatar } from '@/components/identity-visuals'
import { PageColumn } from '@/components/page-column'
import { api, type ProjectListItem, type ProjectOverview } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { notificationTime } from '@/lib/notification-groups'
import * as m from '@/paraglide/messages.js'

/**
 * The all-projects home (multi-project landing): one calm row per project
 * with the same aligned facts — next scheduled, last published, and what
 * needs attention — plus a quiet one-line summary above the list.
 * Per-project Overview stays the calendar; this surface only routes to it
 * (ADR-057 keeps each route's single job).
 */
export function AllProjectsHome({ projects }: { readonly projects: readonly ProjectListItem[] }) {
    const { locale } = useLanguage()
    const { selectedWorkspaceId } = useDashboardGlobal()
    const failingBackups = useFailingBackups()
    const [clientFilter, setClientFilter] = useState('__all__')
    const clientsQuery = useQuery({
        queryKey: ['workspace-clients', selectedWorkspaceId],
        enabled: selectedWorkspaceId !== null,
        queryFn: () => api.listWorkspaceClients(selectedWorkspaceId ?? ''),
    })
    const clients = clientsQuery.data?.clients ?? []
    const displayedProjects = projects.filter(project => {
        if (clientFilter === '__all__') return true
        if (clientFilter === '__none__') return project.clientId === null
        return project.clientId === clientFilter
    })
    const query = useQuery({
        queryKey: ['project-overviews'],
        queryFn: () => api.getProjectOverviews(),
    })
    const summaries = query.data?.projects ?? []
    const byId = new Map(summaries.map(summary => [summary.projectId, summary]))
    // The header line counts only the projects on display (the current
    // workspace, narrowed by the client filter), never every overview the API returned.
    const displayedIds = new Set(displayedProjects.map(project => project.id))
    const visibleSummaries = summaries.filter(summary => displayedIds.has(summary.projectId))
    const summaryLine =
        query.data === undefined ? null : summaryText(visibleSummaries, displayedProjects.length)

    return (
        <PageColumn variant="management">
            <section aria-label={m.nav_all_projects()}>
                {summaryLine === null ? null : (
                    <p className="mb-3 text-sm text-muted-foreground">{summaryLine}</p>
                )}
                {failingBackups === null ? null : (
                    <BackupAttentionRow
                        className="mb-3 flex items-center gap-3 rounded-lg bg-surface-raised px-4 py-3.5 text-sm outline-none transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring page-sm:px-5"
                        state={failingBackups}
                    />
                )}
                {clients.length > 0 ? (
                    <div className="mb-3 flex justify-end">
                        <Select
                            items={Object.fromEntries([
                                ['__all__', m.nav_all_clients_label()],
                                ['__none__', m.nav_no_client_label()],
                                ...clients.map(client => [client.id, client.name] as const),
                            ])}
                            value={clientFilter}
                            onValueChange={value => setClientFilter(value ?? '__all__')}>
                            <SelectTrigger aria-label={m.clients_filter_label()} className="w-48">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent align="end">
                                <SelectItem value="__all__">{m.nav_all_clients_label()}</SelectItem>
                                <SelectItem value="__none__">{m.nav_no_client_label()}</SelectItem>
                                {clients.map(client => (
                                    <SelectItem key={client.id} value={client.id}>
                                        {client.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                ) : null}
                <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised shadow-surface">
                    {displayedProjects.map(project => {
                        const summary = byId.get(project.id)
                        const attention = summary === undefined ? [] : attentionPhrases(summary)
                        return (
                            <li key={project.id}>
                                <Link
                                    className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3.5 outline-none transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring page-sm:grid-cols-[auto_minmax(0,14rem)_minmax(0,2.35fr)_minmax(0,1.35fr)_minmax(0,1fr)_auto] page-sm:px-5"
                                    params={{ projectId: project.id }}
                                    to="/dashboard/projects/$projectId/overview">
                                    <ResourceAvatar
                                        imageUrl={project.imageUrl}
                                        kind="project"
                                        name={project.name}
                                        seed={project.id}
                                        size="lg"
                                    />
                                    <span className="min-w-0 truncate text-sm font-medium">
                                        {project.name}
                                    </span>
                                    {/* Two lines on a phone, one aligned line on a page: the facts
                                        become columns of the row itself, so each keeps the width
                                        its fragment needs (audit: the values were cut mid-word). */}
                                    <span className="col-span-2 col-start-2 grid gap-1 page-sm:contents">
                                        <span className="block truncate text-xs text-muted-foreground">
                                            {nextText(summary, locale)}
                                        </span>
                                        <span className="block truncate text-xs text-muted-foreground">
                                            {lastText(summary, locale)}
                                        </span>
                                        <span className="block truncate text-xs text-muted-foreground">
                                            {attention.length === 0
                                                ? ' '
                                                : attention.map((phrase, index) => (
                                                      <span key={index}>
                                                          {index > 0 ? ', ' : null}
                                                          {phrase}
                                                      </span>
                                                  ))}
                                        </span>
                                    </span>
                                    <AltArrowRightIcon
                                        aria-hidden="true"
                                        className="col-start-3 row-start-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5 page-sm:col-start-6"
                                    />
                                </Link>
                            </li>
                        )
                    })}
                </ul>
            </section>
        </PageColumn>
    )
}

function attentionPhrases(summary: ProjectOverview): readonly ReactNode[] {
    const phrases: ReactNode[] = []
    if (summary.failedCount > 0) {
        phrases.push(
            <span key="failed" className="text-state-failed">
                {m.projects_home_failed_count({ count: formatMessageNumber(summary.failedCount) })}
            </span>
        )
    }
    if (summary.uncertainCount > 0) {
        phrases.push(
            m.projects_home_uncertain_count({ count: formatMessageNumber(summary.uncertainCount) })
        )
    }
    if (summary.needsReviewCount > 0) {
        phrases.push(
            m.projects_home_review_count({ count: formatMessageNumber(summary.needsReviewCount) })
        )
    }
    if (summary.pendingApprovalsCount > 0) {
        phrases.push(
            m.projects_home_approvals_count({
                count: formatMessageNumber(summary.pendingApprovalsCount),
            })
        )
    }
    if (summary.reconnectChannelCount > 0) {
        phrases.push(
            m.projects_home_reconnect_count({
                count: formatMessageNumber(summary.reconnectChannelCount),
            })
        )
    }
    return phrases
}

/** "Next: Dec 15, 10:56 PM, The spring issue": the value first, the label never repeated. */
function nextText(summary: ProjectOverview | undefined, locale: string): string {
    if (summary?.nextScheduled === undefined || summary.nextScheduled === null) {
        return `${m.projects_home_next_label()}: ${m.projects_home_nothing_scheduled()}`
    }
    const item = summary.nextScheduled
    const parts = [
        formatProjectDateTime(item.scheduledAt, summary.timeZone, locale),
        item.title ?? item.channelName,
    ]
    return `${m.projects_home_next_label()}: ${parts.join(', ')}`
}

/** "Last: 3 days ago": when it went out, which is the fact the row answers with. */
function lastText(summary: ProjectOverview | undefined, locale: string): string {
    if (summary?.lastPublished === undefined || summary.lastPublished === null) {
        return `${m.projects_home_last_label()}: ${m.projects_home_not_published_yet()}`
    }
    const item = summary.lastPublished
    const when = notificationTime(item.publishedAt, summary.timeZone, locale)
    return `${m.projects_home_last_label()}: ${when}`
}

function summaryText(summaries: readonly ProjectOverview[], projectCount: number): string {
    const publishedWeek = summaries.reduce(
        (total, summary) => total + summary.publishedLast7DaysCount,
        0
    )
    const attention = summaries.reduce(
        (total, summary) =>
            total +
            summary.failedCount +
            summary.uncertainCount +
            summary.needsReviewCount +
            summary.pendingApprovalsCount +
            summary.reconnectChannelCount,
        0
    )
    const parts = [m.projects_home_summary_projects({ count: projectCount })]
    if (publishedWeek > 0) {
        parts.push(
            m.projects_home_summary_published_week({ count: formatMessageNumber(publishedWeek) })
        )
    }
    parts.push(
        attention === 0
            ? m.projects_home_summary_attention_clear()
            : m.projects_home_summary_attention({ count: formatMessageNumber(attention) })
    )
    return parts.join(', ')
}
