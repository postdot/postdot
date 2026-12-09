import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import { ResourceAvatar } from '@/components/identity-visuals'
import { PageColumn } from '@/components/page-column'
import { api, type ProjectListItem, type ProjectOverview } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * The all-projects home (multi-project landing): one calm row per project
 * with what needs attention, the next scheduled publication, and the last
 * published item. Per-project Overview stays the calendar; this surface only
 * routes to it (ADR-057 keeps each route's single job).
 */
export function AllProjectsHome({ projects }: { readonly projects: readonly ProjectListItem[] }) {
    const { locale } = useLanguage()
    const query = useQuery({
        queryKey: ['project-overviews'],
        queryFn: () => api.getProjectOverviews(),
    })
    const byId = new Map((query.data?.projects ?? []).map(summary => [summary.projectId, summary]))

    return (
        <PageColumn variant="management">
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised shadow-surface">
                {projects.map(project => {
                    const summary = byId.get(project.id)
                    const attention = summary === undefined ? [] : attentionPhrases(summary)
                    const timeline = summary === undefined ? [] : timelinePhrases(summary, locale)
                    return (
                        <li key={project.id}>
                            <Link
                                className="group flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-surface-hover page-sm:px-5"
                                params={{ projectId: project.id }}
                                to="/dashboard/projects/$projectId/overview">
                                <ResourceAvatar
                                    imageUrl={project.imageUrl}
                                    kind="project"
                                    name={project.name}
                                    seed={project.id}
                                    size="lg"
                                />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium">
                                        {project.name}
                                    </span>
                                    {attention.length > 0 ? (
                                        <span className="mt-0.5 block text-xs text-muted-foreground">
                                            {attention.map((phrase, index) => (
                                                <span key={index}>
                                                    {index > 0 ? ' · ' : null}
                                                    {phrase}
                                                </span>
                                            ))}
                                        </span>
                                    ) : null}
                                    {timeline.map(line => (
                                        <span
                                            key={line}
                                            className="mt-0.5 block truncate text-xs text-muted-foreground">
                                            {line}
                                        </span>
                                    ))}
                                </span>
                                <AltArrowRightIcon
                                    aria-hidden="true"
                                    className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                                />
                            </Link>
                        </li>
                    )
                })}
            </ul>
        </PageColumn>
    )
}

function attentionPhrases(summary: ProjectOverview): readonly ReactNode[] {
    const phrases: ReactNode[] = []
    if (summary.failedCount > 0) {
        phrases.push(
            <span key="failed" className="text-state-failed">
                {m.projects_home_failed_count({ count: summary.failedCount })}
            </span>
        )
    }
    if (summary.uncertainCount > 0) {
        phrases.push(m.projects_home_uncertain_count({ count: summary.uncertainCount }))
    }
    if (summary.needsReviewCount > 0) {
        phrases.push(m.projects_home_review_count({ count: summary.needsReviewCount }))
    }
    if (summary.pendingApprovalsCount > 0) {
        phrases.push(m.projects_home_approvals_count({ count: summary.pendingApprovalsCount }))
    }
    if (summary.reconnectChannelCount > 0) {
        phrases.push(m.projects_home_reconnect_count({ count: summary.reconnectChannelCount }))
    }
    return phrases
}

function timelinePhrases(summary: ProjectOverview, locale: string): readonly string[] {
    const lines: string[] = []
    if (summary.nextScheduled !== null) {
        const item = summary.nextScheduled
        const parts = [
            ...(item.title === null ? [] : [item.title]),
            item.channelName,
            formatProjectDateTime(item.scheduledAt, summary.timeZone, locale),
        ]
        lines.push(`${m.projects_home_next_label()}: ${parts.join(' · ')}`)
    }
    if (summary.lastPublished !== null) {
        const item = summary.lastPublished
        const parts = [
            ...(item.title === null ? [] : [item.title]),
            item.channelName,
            formatProjectDateTime(item.publishedAt, summary.timeZone, locale),
        ]
        lines.push(`${m.projects_home_last_label()}: ${parts.join(' · ')}`)
    }
    return lines
}
