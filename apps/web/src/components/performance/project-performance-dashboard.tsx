import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { toast } from '@postdot/ui/components/toast'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMemo, useRef, useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import { ActiveFilters, FilterMenu, type FilterGroup } from '@/components/filter-controls'
import { CadencePanel } from '@/components/performance/performance-cadence-panel'
import { EngagementPanel } from '@/components/performance/performance-engagement-panel'
import {
    formatDelta,
    KpiStrip,
    kpiLabels,
    type KpiCell,
} from '@/components/performance/performance-kpi-strip'
import { ResultsPanel } from '@/components/performance/performance-results-panel'
import { TopPanel } from '@/components/performance/performance-top-panel'
import { WhenPanel } from '@/components/performance/performance-when-panel'
import { WherePanel } from '@/components/performance/performance-where-panel'
import { QueryErrorState } from '@/components/query-error-state'
import { api } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatDate, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import {
    channelDelivery,
    channelPerformance,
    completeWeeks,
    delta,
    engagementComparisonIsHonest,
    civilDayLabel,
    performanceToolbarVisible,
    periodDays,
    previousRange,
    providerCatalog,
    seriesColors,
    summaryOf,
    weeklyCadence,
    weeklyEngagement,
    type ChannelPerformance,
    type PerformancePeriod,
} from '@/lib/performance-dashboard'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { performanceProviderForChannel } from '@/lib/publication-performance'
import { readPerformanceCsv } from '@/lib/publication-performance-export'
import * as m from '@/paraglide/messages.js'

/**
 * The Performance page: did we show up, what worked, where, and when.
 *
 * Everything above the fold is delivery, which is recorded as it happens and compares
 * freely. Engagement enters at the strip and grows as you scroll, and it never claims more
 * than the last collection: a number nobody measured is a dash with a reason rather than a
 * zero, and a comparison that would need snapshots from inside the earlier window is
 * refused in words instead of invented.
 */
export function ProjectPerformanceDashboard({
    days,
    compare,
    channelId,
    hasPublishedHistory,
    timeAxis = 'ltr',
    onCompareChange: _onCompareChange,
    onChannelChange,
}: {
    readonly days: PerformancePeriod
    readonly compare: boolean
    readonly channelId: string | null
    /**
     * Whether anything was ever published in this project, answered outside the current
     * period and channel filter; `null` while that read is outstanding. The toolbar row
     * hides only on a confirmed empty record (see `performanceToolbarVisible`).
     */
    readonly hasPublishedHistory: boolean | null
    /**
     * How the time axis reads. The product draws one physical left-to-right orientation in
     * every locale, because a mirrored axis puts the newest day on the left while every other
     * list on the page starts at the start; `mirror` exists so the owner can compare the two
     * on the same data before that becomes final.
     */
    readonly timeAxis?: 'ltr' | 'mirror'
    readonly onCompareChange: (next: boolean) => void
    readonly onChannelChange: (next: string | null) => void
}) {
    const { locale } = useLanguage()
    const { channels: projectChannels, project } = useProjectDashboard()
    const navigate = useNavigate({ from: '/dashboard/projects/$projectId/performance' })
    const [exporting, setExporting] = useState(false)
    const exportAbort = useRef<AbortController | null>(null)
    const [chosenBestTimeChannel, setChosenBestTimeChannel] = useState<string | null>(null)

    const analyticsQuery = useQuery({
        queryKey: [...projectQueryKeys.deliveryAnalytics(project.id), days, channelId ?? 'all'],
        queryFn: () =>
            api.getProjectAnalytics(project.id, {
                days,
                ...(channelId === null ? {} : { channelId }),
            }),
        staleTime: 30_000,
    })
    const current = analyticsQuery.data
    const previousWindow = current === undefined ? null : previousRange(current)

    const previousQuery = useQuery({
        queryKey: [
            ...projectQueryKeys.deliveryAnalytics(project.id),
            'previous',
            days,
            // The current period ends now, so its exact bounds move with every refresh. By the
            // hour, a refresh reuses the comparison instead of reading a month again.
            Math.floor((previousWindow?.from ?? 0) / 3_600_000),
            channelId ?? 'all',
        ],
        queryFn: () =>
            api.getProjectAnalytics(project.id, {
                from: previousWindow!.from,
                to: previousWindow!.to,
                ...(channelId === null ? {} : { channelId }),
            }),
        enabled: previousWindow !== null && compare,
        staleTime: 60_000,
    })

    const engagementQuery = useQuery({
        queryKey: [
            ...projectQueryKeys.deliveryAnalytics(project.id),
            'engagement',
            days,
            channelId ?? 'all',
        ],
        queryFn: () =>
            api.getProjectEngagement(project.id, {
                days,
                ...(channelId === null ? {} : { channelId }),
            }),
        staleTime: 30_000,
    })
    const previousEngagementQuery = useQuery({
        queryKey: [
            ...projectQueryKeys.deliveryAnalytics(project.id),
            'engagement-previous',
            previousWindow?.from ?? 0,
            previousWindow?.to ?? 0,
            channelId ?? 'all',
        ],
        queryFn: () =>
            api.getProjectEngagement(project.id, {
                from: previousWindow!.from,
                to: previousWindow!.to,
                ...(channelId === null ? {} : { channelId }),
            }),
        enabled: previousWindow !== null && compare,
        staleTime: 60_000,
    })
    const topQuery = useQuery({
        queryKey: [
            ...projectQueryKeys.deliveryAnalytics(project.id),
            'top',
            days,
            channelId ?? 'all',
        ],
        queryFn: () =>
            api.listProjectTopPublications(project.id, {
                days,
                limit: 8,
                ...(channelId === null ? {} : { channelId }),
            }),
        staleTime: 30_000,
    })
    const catalogQuery = useQuery({
        queryKey: ['analytics-provider-metrics'],
        queryFn: () => api.listAnalyticsProviderMetrics(),
        staleTime: 60 * 60 * 1000,
    })
    const inboxQuery = useQuery({
        queryKey: [...projectQueryKeys.deliveryAnalytics(project.id), 'inbox-counts'],
        queryFn: () => api.listProjectInbox(project.id, { limit: 1 }),
        staleTime: 30_000,
    })

    const catalog = useMemo(
        () => providerCatalog(catalogQuery.data?.providers ?? []),
        [catalogQuery.data]
    )
    const rows: ChannelPerformance[] = useMemo(() => {
        if (current === undefined) return []
        const delivery = channelDelivery(current)
        const engagement = new Map(
            (engagementQuery.data?.channels ?? []).map(channel => [channel.channelId, channel])
        )
        return projectChannels
            .map(channel =>
                channelPerformance({
                    channelId: channel.id,
                    channelName: channel.name,
                    provider: performanceProviderForChannel(channel),
                    catalog,
                    delivery: delivery.get(channel.id) ?? {
                        published: 0,
                        failed: 0,
                        ambiguous: 0,
                    },
                    engagement: engagement.get(channel.id) ?? null,
                })
            )
            .sort((left, right) => right.published - left.published)
    }, [current, engagementQuery.data, projectChannels, catalog])

    const measuredByChannel = useMemo(
        () =>
            new Map(
                (engagementQuery.data?.channels ?? []).map(channel => [
                    channel.channelId,
                    channel.measuredPublications,
                ])
            ),
        [engagementQuery.data]
    )
    const bestTimeChannels = useMemo(
        () =>
            rows
                .filter(
                    row =>
                        row.reportsEngagement && (channelId === null || row.channelId === channelId)
                )
                .map(row => ({
                    channelId: row.channelId,
                    name: row.channelName,
                    measuredPublications: measuredByChannel.get(row.channelId) ?? 0,
                }))
                .sort((left, right) => right.measuredPublications - left.measuredPublications),
        [rows, measuredByChannel, channelId]
    )
    const bestTimeChannelId = bestTimeChannels.some(
        channel => channel.channelId === chosenBestTimeChannel
    )
        ? chosenBestTimeChannel
        : (bestTimeChannels[0]?.channelId ?? null)
    const matrixQuery = useQuery({
        queryKey: [
            ...projectQueryKeys.deliveryAnalytics(project.id),
            'best-time',
            bestTimeChannelId ?? 'none',
        ],
        queryFn: () => api.getChannelBestTimeMatrix(project.id, bestTimeChannelId!),
        enabled: bestTimeChannelId !== null,
        staleTime: 60_000,
    })

    if (analyticsQuery.isError) {
        return <QueryErrorState onRetry={() => void analyticsQuery.refetch()} />
    }
    if (current === undefined) return <PerformanceSkeleton />
    // A failed engagement or catalog read must not pose as measured zeros or as a
    // platform that cannot report: say the read failed and offer the retry.
    if (engagementQuery.isError || catalogQuery.isError) {
        return (
            <QueryErrorState
                onRetry={() => {
                    if (engagementQuery.isError) void engagementQuery.refetch()
                    if (catalogQuery.isError) void catalogQuery.refetch()
                }}
            />
        )
    }

    const deliveryDays = periodDays(current)
    const previousDays =
        compare && previousQuery.data !== undefined ? periodDays(previousQuery.data) : []
    const reportingChannels =
        channelId === null
            ? rows.filter(row => row.reportsEngagement).length
            : rows.find(row => row.channelId === channelId)?.reportsEngagement === true
              ? 1
              : 0
    const summary = summaryOf(deliveryDays, engagementQuery.data ?? null, reportingChannels)
    const previousSummary = summaryOf(
        previousDays,
        previousEngagementQuery.data ?? null,
        reportingChannels
    )
    const comparable = compare && previousQuery.data !== undefined
    const engagementComparable =
        comparable &&
        previousWindow !== null &&
        previousEngagementQuery.data !== undefined &&
        engagementComparisonIsHonest(previousEngagementQuery.data, previousWindow)

    const publishedDelta = delta({
        current: summary.published,
        previous: previousSummary.published,
        comparable,
    })
    const interactionsDelta =
        summary.interactions === null
            ? null
            : delta({
                  current: summary.interactions,
                  previous: previousSummary.interactions ?? 0,
                  comparable: engagementComparable,
              })
    const coverage = m.performance_channels_label({
        count: formatNumber(summary.reportingChannels, locale),
        total: formatNumber(
            channelId === null ? Math.max(rows.length, summary.reportingChannels) : 1,
            locale
        ),
    })

    const kpis: KpiCell[] = [
        {
            key: 'published',
            label: kpiLabels.published(),
            value: summary.published,
            delta: publishedDelta,
            detail:
                publishedDelta === null
                    ? m.performance_no_earlier()
                    : formatDelta(publishedDelta, locale),
        },
        {
            key: 'interactions',
            label: kpiLabels.interactions(),
            value: summary.interactions,
            delta: interactionsDelta,
            detail:
                summary.interactions === null
                    ? m.performance_not_collected()
                    : interactionsDelta === null
                      ? coverage
                      : formatDelta(interactionsDelta, locale),
        },
        {
            key: 'replies',
            label: kpiLabels.replies(),
            // Replies are not measured per period, so the cell draws a dash; the
            // detail carries the live open count for what it is, never dressed as
            // the period's replies, and never a zero while the read is outstanding.
            value: null,
            delta: null,
            detail:
                inboxQuery.data === undefined
                    ? m.performance_not_collected()
                    : m.performance_open_replies({
                          count: formatNumber(inboxQuery.data.unrepliedCount, locale),
                      }),
        },
        {
            key: 'reach',
            label: kpiLabels.reach(),
            value: summary.reach,
            delta: null,
            detail:
                summary.reach === null
                    ? m.performance_not_reported_by_platform()
                    : m.performance_channels_label({
                          count: formatNumber(summary.reachChannels, locale),
                          total: formatNumber(summary.reportingChannels, locale),
                      }),
        },
        {
            key: 'attention',
            label: kpiLabels.attention(),
            value: summary.failed + summary.ambiguous,
            delta: null,
            detail: m.performance_attention_summary({
                failed: formatNumber(summary.failed, locale),
                ambiguous: formatNumber(summary.ambiguous, locale),
            }),
            tone: summary.failed + summary.ambiguous > 0 ? 'attention' : 'quiet',
        },
    ]

    // A month of daily ticks cannot all fit: keep six, on the days the axis actually reaches.
    const labelEvery = Math.max(1, Math.ceil(deliveryDays.length / 6))
    const dayLabels = new Map(
        deliveryDays.map(
            (day, index) =>
                [
                    day.date,
                    index % labelEvery === 0 || index === deliveryDays.length - 1
                        ? civilDayLabel(day.date, locale)
                        : '',
                ] as const
        )
    )
    const weeks = completeWeeks(deliveryDays)
    const weekLabels = new Map(
        weeks.map(week => [week.start, civilDayLabel(week.start, locale)] as const)
    )
    const engagementChannels = rows
        .filter(row => row.reportsEngagement)
        .map(row => ({ channelId: row.channelId, name: row.channelName }))
    const colors = seriesColors(engagementChannels.map(channel => channel.channelId))
    const readings = engagementQuery.data?.readings ?? []
    const engagementWeeks = weeklyEngagement(readings, weeks)
    const cadence = weeklyCadence(deliveryDays, readings, weeks)
    const neverPublished =
        summary.published === 0 &&
        summary.measuredPublications === 0 &&
        (topQuery.data?.publications.length ?? 0) === 0
    // The row filters and exports this window, so it exists only when the record has
    // something in it or a filter is active to clear (ADR-103 §2).
    const showToolbar = performanceToolbarVisible({
        hasPublishedHistory,
        hasActiveFilter: channelId !== null,
    })

    const channelGroup: FilterGroup = {
        id: 'channel',
        label: m.delivery_destination(),
        anyValue: 'all',
        selected: [channelId ?? 'all'],
        onChange: values =>
            onChannelChange(values[0] === undefined || values[0] === 'all' ? null : values[0]),
        options: projectChannels.map(channel => ({ value: channel.id, label: channel.name })),
    }

    const exportWindow = { from: current.range.from, to: current.range.to }

    async function exportCsv() {
        if (exporting) return
        exportAbort.current?.abort()
        const controller = new AbortController()
        exportAbort.current = controller
        setExporting(true)
        const exportedAt = Date.now()
        try {
            const csv = await readPerformanceCsv(
                {
                    projectId: project.id,
                    tagIds: [],
                    channels: projectChannels,
                    signal: controller.signal,
                    exportedAt,
                    ...(channelId === null ? {} : { channelId }),
                    from: exportWindow.from,
                    to: exportWindow.to,
                },
                api
            )
            if (controller.signal.aborted) return
            const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
            try {
                const link = document.createElement('a')
                link.href = url
                link.download = `postdot-performance-${project.id}-${new Date(exportedAt).toISOString().slice(0, 10)}.csv`
                document.body.append(link)
                link.click()
                link.remove()
            } finally {
                window.setTimeout(() => URL.revokeObjectURL(url), 1000)
            }
            toast.add({ type: 'success', title: m.performance_export_done() })
        } catch {
            if (!controller.signal.aborted)
                toast.add({ type: 'error', title: m.performance_export_failed() })
        } finally {
            if (exportAbort.current === controller) exportAbort.current = null
            setExporting(false)
        }
    }

    return (
        <div className="mt-4 flex min-w-0 flex-col gap-4">
            {showToolbar ? (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                            <span>
                                {rangeLine(
                                    current.range.from,
                                    current.range.to,
                                    project.timeZone,
                                    locale
                                )}
                                , {project.timeZone}
                            </span>
                            {comparable && previousQuery.data !== undefined ? (
                                <span>
                                    {m.performance_compared_with({
                                        range: rangeLine(
                                            previousQuery.data.range.from,
                                            previousQuery.data.range.to,
                                            project.timeZone,
                                            locale
                                        ),
                                    })}
                                </span>
                            ) : null}
                        </p>
                        <div className="flex flex-wrap items-center gap-1">
                            <FilterMenu groups={[channelGroup]} />
                            <Link
                                className={buttonVariants({ size: 'sm', variant: 'ghost' })}
                                to="/dashboard/projects/$projectId/report"
                                params={{ projectId: project.id }}
                                search={{
                                    tagIds: undefined,
                                    days,
                                    deliveryChannel: channelId ?? undefined,
                                    deliveryCampaign: undefined,
                                }}>
                                {m.performance_full_report()}
                            </Link>
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={exporting}
                                onClick={() => void exportCsv()}>
                                {exporting
                                    ? m.performance_export_pending()
                                    : m.performance_export_csv()}
                            </Button>
                        </div>
                    </div>
                    <ActiveFilters groups={[channelGroup]} />
                </>
            ) : null}

            {neverPublished ? (
                <EmptyState
                    illustration="data"
                    title={m.delivery_empty()}
                    description={m.performance_never_published_description()}
                    action={
                        <Button
                            onClick={() =>
                                void navigate({
                                    to: '/dashboard/projects/$projectId/publications/new',
                                    params: { projectId: project.id },
                                })
                            }>
                            {m.nav_new_publication()}
                        </Button>
                    }
                />
            ) : (
                <>
                    <KpiStrip cells={kpis} />
                    <ResultsPanel
                        days={deliveryDays}
                        previous={previousDays}
                        labels={dayLabels}
                        compare={comparable}
                        collectedAt={engagementQuery.data?.lastCollectedAt ?? null}
                        timeZone={project.timeZone}
                        locale={locale}
                        reverse={timeAxis === 'mirror'}
                    />
                    <EngagementPanel
                        weeks={engagementWeeks}
                        channels={engagementChannels.map(channel => ({
                            channelId: channel.channelId,
                            name: channel.name,
                            color: colors.get(channel.channelId) ?? 'var(--chart-series-6)',
                        }))}
                        labels={weekLabels}
                        locale={locale}
                    />
                    <div className="grid min-w-0 gap-4 page-lg:grid-cols-2">
                        <WherePanel channels={rows} locale={locale} timeZone={project.timeZone} />
                        <WhenPanel
                            channels={bestTimeChannels}
                            selectedChannelId={bestTimeChannelId}
                            matrix={matrixQuery.data ?? null}
                            onSelectChannel={setChosenBestTimeChannel}
                            locale={locale}
                        />
                    </div>
                    <TopPanel
                        publications={topQuery.data?.publications ?? []}
                        unmeasured={topQuery.data?.unmeasured ?? 0}
                        collectedAt={topQuery.data?.lastCollectedAt ?? null}
                        locale={locale}
                        timeZone={project.timeZone}
                        onOpenPost={postId =>
                            void navigate({
                                to: '/dashboard/projects/$projectId/posts/$postId',
                                params: { projectId: project.id, postId },
                            })
                        }
                    />
                    <CadencePanel weeks={cadence} labels={weekLabels} locale={locale} />
                </>
            )}
        </div>
    )
}

function rangeLine(from: number, to: number, timeZone: string, locale: string): string {
    const last = Math.max(from, from + (to - from) - 1)
    return `${formatDate(from, timeZone, locale)} - ${formatDate(last, timeZone, locale)}`
}

function PerformanceSkeleton() {
    return (
        <SkeletonRegion label={m.performance_title()}>
            <div className="mt-4 flex flex-col gap-4">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-64 w-full" />
                <Skeleton className="h-52 w-full" />
            </div>
        </SkeletonRegion>
    )
}
