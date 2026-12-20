import { Button } from '@postdot/ui/components/button'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { useQueries, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { lazy, Suspense, useMemo } from 'react'

import { EmptyState } from '@/components/empty-state'
import { FilterMenu, type FilterGroup } from '@/components/filter-controls'
import type { ProjectTrendProps } from '@/components/performance/performance-charts'
import { KpiStrip, kpiLabels, type KpiCell } from '@/components/performance/performance-kpi-strip'
import { PerformancePanel } from '@/components/performance/performance-panel'
import { QueryErrorState } from '@/components/query-error-state'
import { api } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { getBrowserTimeZone } from '@/lib/date-time'
import { formatDate, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import {
    civilDayLabel,
    completeWeeks,
    performanceToolbarVisible,
    periodDays,
    seriesColors,
    weekStartKey,
    type PerformancePeriod,
} from '@/lib/performance-dashboard'
import { projectQueryKeys } from '@/lib/project-query-keys'
import * as m from '@/paraglide/messages.js'

const chartedProjects = 6

const ProjectTrend = lazy(() =>
    import('@/components/performance/performance-charts').then(module => ({
        default: module.ProjectTrend,
    }))
)

/**
 * The workspace view: how the projects a person can see are doing, in one period.
 *
 * The table is the spine, because a row per project is the honest unit at this scope. Only
 * counts that add become workspace totals: publications, failures and the projects that
 * published. Engagement stays per row beside its own collection date, because projects are
 * refreshed at different times and adding their snapshots would describe a moment that
 * never existed.
 */
export function WorkspacePerformanceDashboard({
    workspaceId,
    workspaceName,
    days,
    clientId,
    hasPublishedHistory,
    onClientChange,
}: {
    readonly workspaceId: string
    readonly workspaceName: string
    readonly days: PerformancePeriod
    readonly clientId: string | null
    /**
     * Whether anything was ever published in this workspace, answered outside the current
     * period and client filter; `null` while that read is outstanding. The toolbar row
     * hides only on a confirmed empty record (see `performanceToolbarVisible`).
     */
    readonly hasPublishedHistory: boolean | null
    readonly onClientChange: (next: string | null) => void
}) {
    const { locale } = useLanguage()
    const { selectedWorkspaceId } = useDashboardGlobal()
    const browserZone = getBrowserTimeZone()
    const clientsQuery = useQuery({
        queryKey: ['workspace-clients', workspaceId],
        queryFn: () => api.listWorkspaceClients(workspaceId),
        staleTime: 60_000,
    })
    const workspaceQuery = useQuery({
        retry: 1,
        queryKey: ['workspace-analytics', workspaceId, days, clientId ?? 'all'],
        queryFn: () =>
            api.getWorkspaceAnalytics(workspaceId, {
                days,
                ...(clientId === null ? {} : { clientId }),
            }),
        staleTime: 30_000,
    })
    const rows = workspaceQuery.data?.projects ?? []
    const charted = useMemo(
        () =>
            [...rows]
                .sort((left, right) => right.published - left.published)
                .slice(0, chartedProjects),
        [rows]
    )
    const seriesQueries = useQueries({
        queries: charted.map(project => ({
            retry: 1,
            queryKey: [
                ...projectQueryKeys.deliveryAnalytics(project.projectId),
                'workspace-series',
            ],
            queryFn: () => api.getProjectAnalytics(project.projectId, { days: 84 }),
            staleTime: 60_000,
        })),
    })

    const clientGroup: FilterGroup = {
        id: 'client',
        label: m.nav_client_label(),
        anyValue: 'all',
        selected: [clientId ?? 'all'],
        onChange: values =>
            onClientChange(values[0] === undefined || values[0] === 'all' ? null : values[0]),
        options: (clientsQuery.data?.clients ?? []).map(client => ({
            value: client.id,
            label: client.name,
        })),
    }

    if (workspaceQuery.isError) {
        return <QueryErrorState onRetry={() => void workspaceQuery.refetch()} />
    }
    if (workspaceQuery.data === undefined) {
        return (
            <SkeletonRegion label={m.performance_title()}>
                <div className="mt-4 flex flex-col gap-4">
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-64 w-full" />
                </div>
            </SkeletonRegion>
        )
    }

    const totals = workspaceQuery.data.totals
    // Publications inside the current view already prove a history, whatever the
    // widest-window read outstanding says; the row hides only on a confirmed empty
    // record with no client filter to clear (ADR-103 §2).
    const showToolbar = performanceToolbarVisible({
        hasPublishedHistory: totals.published > 0 ? true : hasPublishedHistory,
        hasActiveFilter: clientId !== null,
    })
    const publishing = rows.filter(project => project.published > 0).length
    const withReadings = rows.filter(project => project.measuredPublications > 0).length
    const collectedAt = workspaceQuery.data.lastCollectedAt
    const kpis: KpiCell[] = [
        {
            key: 'published',
            label: m.performance_workspace_projects(),
            value: publishing,
            delta: null,
            detail: m.performance_channels_label({
                count: formatNumber(publishing, locale),
                total: formatNumber(rows.length, locale),
            }),
        },
        {
            key: 'interactions',
            label: m.performance_workspace_publications(),
            value: totals.published,
            delta: null,
            detail: m.performance_channels_label({
                count: formatNumber(withReadings, locale),
                total: formatNumber(rows.length, locale),
            }),
        },
        {
            key: 'replies',
            label: kpiLabels.attention(),
            value: totals.failed + totals.ambiguous,
            delta: null,
            detail: m.performance_attention_summary({
                failed: formatNumber(totals.failed, locale),
                ambiguous: formatNumber(totals.ambiguous, locale),
            }),
            tone: totals.failed + totals.ambiguous > 0 ? 'attention' : 'quiet',
        },
        {
            key: 'reach',
            label: kpiLabels.interactions(),
            value: totals.interactions === 0 ? null : totals.interactions,
            delta: null,
            detail:
                collectedAt === null
                    ? m.performance_not_collected()
                    : m.performance_as_collected({
                          date: formatDate(collectedAt, browserZone, locale),
                      }),
        },
    ]
    const colors = seriesColors(charted.map(project => project.projectId))
    // One shared set of complete weeks, so every line covers the same span.
    const firstSeries = seriesQueries[0]?.data
    const seriesWeeks = firstSeries === undefined ? [] : completeWeeks(periodDays(firstSeries))
    const points = seriesQueries.flatMap((query, index) => {
        const project = charted[index]
        if (project === undefined || query.data === undefined) return []
        const days_ = periodDays(query.data)
        const byWeek = new Map(seriesWeeks.map(week => [week.start, 0]))
        for (const day of days_) {
            const start = weekStartKey(day.date)
            if (byWeek.has(start)) byWeek.set(start, (byWeek.get(start) ?? 0) + day.published)
        }
        return [...byWeek.entries()].map(([week, value]) => ({
            week,
            projectId: project.projectId,
            value,
        }))
    })
    const labels = new Map(
        seriesWeeks.map(week => [week.start, civilDayLabel(week.start, locale)] as const)
    )

    return (
        <div className="mt-4 flex min-w-0 flex-col gap-4">
            {showToolbar ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                        <span>{workspaceName}</span>
                        {collectedAt === null ? null : (
                            <span>
                                {m.performance_as_collected({
                                    date: formatDate(collectedAt, browserZone, locale),
                                })}
                            </span>
                        )}
                    </p>
                    <div className="flex flex-wrap items-center gap-1">
                        <FilterMenu groups={[clientGroup]} />
                    </div>
                </div>
            ) : null}

            {totals.published === 0 ? (
                <EmptyState
                    illustration="data"
                    title={m.performance_workspace_empty()}
                    description={m.delivery_empty_description()}
                    action={
                        <Button
                            render={
                                <Link
                                    to="/dashboard"
                                    search={{ workspaceId: selectedWorkspaceId ?? undefined }}
                                />
                            }>
                            {m.nav_projects()}
                        </Button>
                    }
                />
            ) : (
                <>
                    <KpiStrip cells={kpis} />
                    {seriesQueries.some(query => query.isError) ? (
                        <QueryErrorState
                            onRetry={() => {
                                for (const query of seriesQueries) {
                                    if (query.isError) void query.refetch()
                                }
                            }}
                        />
                    ) : points.length === 0 ? null : (
                        <PerformancePanel title={m.performance_publications_per_week()}>
                            <div dir="ltr" className="min-w-0">
                                <ProjectTrendChart
                                    points={points}
                                    labels={labels}
                                    domain={charted.map(project => project.projectId)}
                                    range={charted.map(
                                        project =>
                                            colors.get(project.projectId) ?? 'var(--chart-series-6)'
                                    )}
                                    ariaLabel={m.performance_publications_per_week()}
                                    ariaDescription={m.performance_collection_note()}
                                />
                            </div>
                            <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                                {charted.map(project => (
                                    <li
                                        key={project.projectId}
                                        className="inline-flex items-center gap-1.5">
                                        <span
                                            aria-hidden="true"
                                            className="inline-block h-0.5 w-4 rounded-full"
                                            style={{
                                                background:
                                                    colors.get(project.projectId) ??
                                                    'var(--chart-series-6)',
                                            }}
                                        />
                                        {project.projectName}
                                    </li>
                                ))}
                            </ul>
                        </PerformancePanel>
                    )}
                    <PerformancePanel title={m.performance_workspace_projects()}>
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-0 text-start text-xs">
                                <thead>
                                    <tr className="text-muted-foreground">
                                        <th
                                            scope="col"
                                            className="pb-1 pe-2 text-start font-normal">
                                            {m.nav_overview()}
                                        </th>
                                        <th
                                            scope="col"
                                            className="pb-1 pe-2 text-start font-normal">
                                            {m.nav_client_label()}
                                        </th>
                                        <th scope="col" className="pb-1 ps-2 text-end font-normal">
                                            {m.delivery_published()}
                                        </th>
                                        <th
                                            scope="col"
                                            className="hidden pb-1 ps-2 text-end font-normal page-lg:table-cell">
                                            {m.nav_needs_attention()}
                                        </th>
                                        <th scope="col" className="pb-1 ps-2 text-end font-normal">
                                            {m.performance_interactions()}
                                        </th>
                                        <th scope="col" className="pb-1 ps-2 text-end font-normal">
                                            {m.performance_last_collected()}
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map(project => (
                                        <tr
                                            key={project.projectId}
                                            className="border-t border-border">
                                            <th
                                                scope="row"
                                                className="py-1.5 pe-2 text-start font-normal">
                                                <Link
                                                    to="/dashboard/projects/$projectId/performance"
                                                    params={{ projectId: project.projectId }}
                                                    search={{
                                                        days,
                                                        deliveryChannel: undefined,
                                                        deliveryCampaign: undefined,
                                                        compare: undefined,
                                                        timeAxis: undefined,
                                                        tagIds: undefined,
                                                        publicationId: undefined,
                                                        provider: undefined,
                                                        metric: undefined,
                                                        from: undefined,
                                                        to: undefined,
                                                    }}
                                                    className="hover:underline">
                                                    {project.projectName}
                                                </Link>
                                            </th>
                                            <td className="py-1.5 pe-2 text-start text-muted-foreground">
                                                {project.clientName ?? '—'}
                                            </td>
                                            <td className="py-1.5 ps-2 text-end tabular-nums">
                                                {formatNumber(project.published, locale)}
                                            </td>
                                            <td className="hidden py-1.5 ps-2 text-end tabular-nums page-lg:table-cell">
                                                {project.failed + project.ambiguous === 0
                                                    ? '—'
                                                    : formatNumber(
                                                          project.failed + project.ambiguous,
                                                          locale
                                                      )}
                                            </td>
                                            <td className="py-1.5 ps-2 text-end tabular-nums">
                                                {project.measuredPublications === 0 ? (
                                                    <span className="text-muted-foreground">
                                                        {m.performance_not_collected()}
                                                    </span>
                                                ) : (
                                                    formatNumber(project.interactions, locale)
                                                )}
                                            </td>
                                            <td className="py-1.5 ps-2 text-end text-muted-foreground">
                                                {project.lastCollectedAt === null
                                                    ? '—'
                                                    : formatDate(
                                                          project.lastCollectedAt,
                                                          getBrowserTimeZone(),
                                                          locale
                                                      )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </PerformancePanel>
                </>
            )}
        </div>
    )
}

function ProjectTrendChart(props: ProjectTrendProps) {
    return (
        <Suspense
            fallback={<div className="rounded-sm bg-surface-inset" style={{ height: 180 }} />}>
            <ProjectTrend {...props} />
        </Suspense>
    )
}
