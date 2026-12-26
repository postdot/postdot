import { Button } from '@postdot/ui/components/button'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { AddIcon } from '@solar-icons/react/linear/add'
import { CalendarIcon } from '@solar-icons/react/linear/calendar'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import {
    ActiveFilters,
    ChoiceMenu,
    type FilterGroup,
    FilterMenu,
} from '@/components/filter-controls'
import { PerformanceSectionHeader } from '@/components/performance-section-header'
import { QueryErrorState } from '@/components/query-error-state'
import { api } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectDate, projectZoneSuffix } from '@/lib/date-time'
import {
    deliveryCounters,
    deliveryCoverageIncomplete,
    deliveryDays,
    deliveryDestinations,
    previousDeliveryRange,
} from '@/lib/delivery-analytics'
import { createDateTimeFormatter, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { isRtlDocument } from '@/lib/locale-direction'
import { formatMessageNumber } from '@/lib/message-number'
import { projectQueryKeys } from '@/lib/project-realtime'
import {
    deliveryAnalyticsPeriods,
    type DeliveryAnalyticsPeriod,
} from '@/lib/publication-performance-search'
import * as m from '@/paraglide/messages.js'

export function DeliveryAnalyticsDashboard({
    days,
    channelId,
    campaignId,
    neverPublished,
}: {
    readonly days: DeliveryAnalyticsPeriod
    readonly channelId?: string
    readonly campaignId?: string
    readonly neverPublished: boolean
}) {
    const { project, channels, projectRole } = useProjectDashboard()
    const { locale } = useLanguage()
    const navigate = useNavigate({ from: '/dashboard/projects/$projectId/report' })
    const [selectedDate, setSelectedDate] = useState<string | null>(null)
    const campaignsQuery = useQuery({
        queryKey: projectQueryKeys.campaigns(project.id),
        queryFn: () => api.listCampaigns(project.id),
        enabled: project.marketingEnabled,
        staleTime: Number.POSITIVE_INFINITY,
        retry: 1,
    })
    const campaigns = campaignsQuery.data?.campaigns ?? []
    // A campaign filter only applies while marketing tools are on; a stale
    // one (deleted campaign, mode turned off) is dropped from the address.
    const selectedCampaignId = project.marketingEnabled ? campaignId : undefined
    useEffect(() => {
        if (campaignId === undefined) return
        const stale =
            !project.marketingEnabled ||
            (campaignsQuery.isSuccess && !campaigns.some(campaign => campaign.id === campaignId))
        if (!stale) return
        void navigate({
            search: current => ({ ...current, deliveryCampaign: undefined }),
            replace: true,
        })
    }, [campaignId, campaigns, campaignsQuery.isSuccess, navigate, project.marketingEnabled])
    // Hover and focus preview a day in the caption without committing it;
    // leaving the bar reverts the caption to the committed day (PUB-16).
    const [previewDate, setPreviewDate] = useState<string | null>(null)
    const bars = useRef(new Map<string, HTMLButtonElement>())
    const query = useQuery({
        queryKey: [
            ...projectQueryKeys.deliveryAnalytics(project.id),
            days,
            channelId ?? 'all',
            selectedCampaignId ?? 'all',
        ],
        queryFn: () =>
            api.getProjectAnalytics(project.id, {
                days,
                channelId,
                campaignId: selectedCampaignId,
            }),
        staleTime: 30_000,
        retry: 1,
        refetchInterval: 30_000,
    })
    const report = query.data
    const comparisonQuery = useQuery({
        queryKey: [
            ...projectQueryKeys.deliveryAnalytics(project.id),
            'comparison',
            days,
            channelId ?? 'all',
            selectedCampaignId ?? 'all',
            report?.range.from,
            report?.range.to,
        ],
        queryFn: () =>
            api.getProjectAnalytics(project.id, {
                ...previousDeliveryRange(report!.range),
                channelId,
                campaignId: selectedCampaignId,
            }),
        enabled: report !== undefined,
        staleTime: 30_000,
        retry: 1,
    })
    const previous = comparisonQuery.data
    const daily = report ? deliveryDays(report) : []
    const counters = report ? deliveryCounters(report) : null
    const previousCounters = previous ? deliveryCounters(previous) : null
    const incomplete = !!report && deliveryCoverageIncomplete(report.coverage)
    const comparisonAvailable =
        !!previous && !incomplete && !deliveryCoverageIncomplete(previous.coverage)
    const destinations = report ? deliveryDestinations(report) : []
    const selectedDay = daily.find(day => day.date === selectedDate) ?? daily.at(-1)
    const displayDay = daily.find(day => day.date === previewDate) ?? selectedDay
    const maximum = Math.max(1, ...daily.map(day => day.published))
    const dayFormatter = useMemo(
        () => createDateTimeFormatter(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }),
        [locale]
    )
    const dayLabel = (date: string) => dayFormatter.format(new Date(`${date}T12:00:00Z`))
    const labels = {
        published: m.delivery_published(),
        failed: m.delivery_failed(),
        ambiguous: m.delivery_ambiguous(),
        retries: m.delivery_retries(),
    }
    const isReportEmpty =
        report !== undefined && counters !== null && !Object.values(counters).some(Boolean)
    const hasActivity = !neverPublished || (report !== undefined && !isReportEmpty)
    const showDestinationSelect = (hasActivity && channels.length > 1) || channelId !== undefined
    const visibleCounterKeys = counters
        ? (Object.keys(labels) as (keyof typeof labels)[]).filter(
              key => key === 'published' || counters[key] > 0
          )
        : []
    const counterGridClass =
        visibleCounterKeys.length === 1
            ? 'grid-cols-1 page-sm:w-fit page-sm:min-w-64'
            : visibleCounterKeys.length === 2
              ? 'grid-cols-2 [&>div:nth-child(2)]:border-s'
              : visibleCounterKeys.length === 3
                ? 'grid-cols-1 page-sm:grid-cols-3 [&>div:nth-child(n+2)]:border-t page-sm:[&>div:nth-child(n+2)]:border-t-0 page-sm:[&>div:nth-child(n+2)]:border-s'
                : 'grid-cols-2 page-lg:grid-cols-4 [&>div:nth-child(n+2)]:page-lg:border-s [&>div:nth-child(2n)]:border-s [&>div:nth-child(n+3)]:border-t [&>div:nth-child(n+3)]:page-lg:border-t-0'
    const destinationFilter: FilterGroup[] = [
        {
            anyValue: 'all',
            id: 'destination',
            label: m.delivery_destination(),
            onChange: values => {
                setSelectedDate(null)
                const value = values[0]
                void navigate({
                    search: current => ({
                        ...current,
                        deliveryChannel: value === undefined || value === 'all' ? undefined : value,
                    }),
                })
            },
            options: [
                { label: m.delivery_all_destinations(), value: 'all' },
                ...(channelId && !channels.some(channel => channel.id === channelId)
                    ? [{ label: m.delivery_retired_destination(), value: channelId }]
                    : []),
                ...channels.map(channel => ({ label: channel.name, value: channel.id })),
            ],
            selected: [channelId ?? 'all'],
        },
        ...(project.marketingEnabled && campaigns.length > 0
            ? [
                  {
                      anyValue: 'all',
                      id: 'campaign',
                      label: m.campaign_filter_label(),
                      onChange: (values: string[]) => {
                          setSelectedDate(null)
                          const value = values[0]
                          void navigate({
                              search: current => ({
                                  ...current,
                                  deliveryCampaign:
                                      value === undefined || value === 'all' ? undefined : value,
                              }),
                          })
                      },
                      options: [
                          { label: m.campaign_filter_all(), value: 'all' },
                          ...campaigns.map(campaign => ({
                              label: campaign.name,
                              value: campaign.id,
                          })),
                      ],
                      selected: [selectedCampaignId ?? 'all'],
                  },
              ]
            : []),
    ]
    const hasDailyBars = daily.some(day => day.published || day.failed || day.ambiguous)
    return (
        <section
            aria-labelledby="delivery-analytics-heading"
            data-delivery-dashboard
            className="mt-6 min-w-0 space-y-4">
            <PerformanceSectionHeader
                heading={m.delivery_results_heading()}
                headingId="delivery-analytics-heading">
                {/* A period is not a filter: it keeps its own control (DESIGN.md "Filters"). */}
                <ChoiceMenu
                    data-delivery-period="true"
                    heading={m.delivery_period()}
                    icon={<CalendarIcon aria-hidden="true" />}
                    onChange={value => {
                        setSelectedDate(null)
                        void navigate({
                            search: current => ({
                                ...current,
                                days: Number(value) as DeliveryAnalyticsPeriod,
                            }),
                        })
                    }}
                    options={deliveryAnalyticsPeriods.map(period => ({
                        label: m.delivery_period_days({ days: formatMessageNumber(period) }),
                        value: String(period),
                    }))}
                    value={String(days)}
                />
                {showDestinationSelect ? <FilterMenu groups={destinationFilter} /> : null}
            </PerformanceSectionHeader>
            {showDestinationSelect ? (
                <div className="empty:hidden">
                    <ActiveFilters groups={destinationFilter} />
                </div>
            ) : null}
            {query.isError ? <QueryErrorState onRetry={() => void query.refetch()} /> : null}
            {!report && query.isPending ? (
                <SkeletonRegion className="mt-4 grid gap-3" label={m.common_loading()}>
                    <Skeleton className="h-4 w-1/3" />
                    <div className="grid gap-3 page-sm:grid-cols-3">
                        {[0, 1, 2].map(counter => (
                            <Skeleton key={counter} className="h-20 rounded-lg" />
                        ))}
                    </div>
                </SkeletonRegion>
            ) : null}
            {report && counters && isReportEmpty ? (
                <EmptyState
                    action={
                        neverPublished && (projectRole === 'owner' || projectRole === 'editor') ? (
                            <Button
                                nativeButton={false}
                                render={
                                    <Link
                                        params={{ projectId: project.id }}
                                        search={{ date: undefined }}
                                        to="/dashboard/projects/$projectId/publications/new"
                                    />
                                }>
                                <AddIcon aria-hidden="true" />
                                {m.overview_new_publication()}
                            </Button>
                        ) : undefined
                    }
                    className="mt-2"
                    description={
                        // Nothing exists yet: say when results come, not what the log lacks (pattern 4).
                        neverPublished
                            ? m.delivery_empty_description()
                            : incomplete
                              ? m.delivery_incomplete()
                              : null
                    }
                    illustration="data"
                    title={m.delivery_empty()}
                />
            ) : report && counters ? (
                <>
                    <p
                        data-delivery-range="true"
                        className="text-xs leading-5 text-muted-foreground">
                        {m.delivery_range({
                            from: formatProjectDate(
                                report.range.from,
                                report.projectTimeZone,
                                locale
                            ),
                            to: formatProjectDate(report.range.to, report.projectTimeZone, locale),
                        })}
                        {/* The dates are read in the project's zone. It is named only when that
                            zone changes their meaning (audit R1: no floating zone token). */}
                        {projectZoneSuffix(report.projectTimeZone)}
                    </p>
                    {incomplete ? (
                        <p role="status" className="text-xs text-muted-foreground">
                            {m.delivery_incomplete()}
                        </p>
                    ) : null}
                    <dl
                        className={`grid overflow-hidden rounded-lg border border-border bg-surface-raised [&>div]:border-border [&>div]:p-4 ${counterGridClass}`}
                        data-delivery-counters>
                        {visibleCounterKeys.map(key => (
                            <div key={key}>
                                <dt className="text-xs text-muted-foreground">{labels[key]}</dt>
                                <dd
                                    className="mt-1 text-2xl font-semibold tabular-nums"
                                    data-delivery-counter={key}>
                                    {formatNumber(counters[key], locale)}
                                </dd>
                                {/* A comparison shows only when one exists (pattern 4). */}
                                {counters[key] !== 0 && comparisonAvailable && previousCounters ? (
                                    <dd className="mt-1 text-xs text-muted-foreground">
                                        {m.delivery_comparison({
                                            difference: formatNumber(
                                                counters[key] - previousCounters[key],
                                                locale,
                                                { signDisplay: 'exceptZero' }
                                            ),
                                        })}
                                    </dd>
                                ) : null}
                            </div>
                        ))}
                    </dl>

                    {hasDailyBars || destinations.length > 0 ? (
                        <div
                            className={`grid min-w-0 gap-4 ${hasDailyBars && destinations.length > 0 ? 'page-lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,1fr)]' : 'grid-cols-1'}`}>
                            {hasDailyBars ? (
                                <div className="min-w-0 rounded-lg border border-border bg-surface-raised p-4">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                        <h3 className="text-sm font-medium">
                                            {m.delivery_daily()}
                                        </h3>
                                    </div>
                                    <div className="mt-4 overflow-x-auto pb-2">
                                        <div
                                            className="flex h-40 items-end gap-1 border-b border-border"
                                            style={{ minWidth: daily.length * 12 }}
                                            role="group"
                                            aria-label={m.delivery_daily()}>
                                            {daily.map((day, index) => (
                                                <button
                                                    key={day.date}
                                                    type="button"
                                                    data-delivery-day={day.date}
                                                    aria-pressed={selectedDay?.date === day.date}
                                                    tabIndex={
                                                        selectedDay?.date === day.date ? 0 : -1
                                                    }
                                                    aria-label={m.delivery_day_label({
                                                        date: dayLabel(day.date),
                                                        published: formatMessageNumber(
                                                            day.published
                                                        ),
                                                        failed: formatMessageNumber(day.failed),
                                                        ambiguous: day.ambiguous,
                                                    })}
                                                    ref={node => {
                                                        if (node) bars.current.set(day.date, node)
                                                        else bars.current.delete(day.date)
                                                    }}
                                                    onClick={() => {
                                                        setPreviewDate(null)
                                                        setSelectedDate(day.date)
                                                    }}
                                                    onMouseEnter={() => setPreviewDate(day.date)}
                                                    onMouseLeave={() => setPreviewDate(null)}
                                                    onFocus={() => setPreviewDate(day.date)}
                                                    onBlur={() => setPreviewDate(null)}
                                                    onKeyDown={event => {
                                                        const rtl = isRtlDocument()
                                                        const nextKey = rtl
                                                            ? 'ArrowLeft'
                                                            : 'ArrowRight'
                                                        const prevKey = rtl
                                                            ? 'ArrowRight'
                                                            : 'ArrowLeft'
                                                        const next =
                                                            event.key === nextKey
                                                                ? Math.min(
                                                                      daily.length - 1,
                                                                      index + 1
                                                                  )
                                                                : event.key === prevKey
                                                                  ? Math.max(0, index - 1)
                                                                  : event.key === 'Home'
                                                                    ? 0
                                                                    : event.key === 'End'
                                                                      ? daily.length - 1
                                                                      : null
                                                        if (next !== null) {
                                                            event.preventDefault()
                                                            const date = daily[next]!.date
                                                            setSelectedDate(date)
                                                            bars.current.get(date)?.focus()
                                                        }
                                                    }}
                                                    className="group flex h-full min-w-2 flex-1 items-end rounded-t-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                                                    <span
                                                        aria-hidden="true"
                                                        className={`block w-full rounded-t-sm ${selectedDay?.date === day.date ? 'bg-primary' : 'bg-foreground/50 group-hover:bg-foreground/70'}`}
                                                        style={{
                                                            height: day.published
                                                                ? `${Math.max(2, (day.published / maximum) * 100)}%`
                                                                : 2,
                                                        }}
                                                    />
                                                </button>
                                            ))}
                                        </div>
                                        <div
                                            aria-hidden="true"
                                            className="mt-2 flex justify-between text-xs text-muted-foreground">
                                            <span>{daily[0] ? dayLabel(daily[0].date) : ''}</span>
                                            <span>
                                                {daily.at(-1) ? dayLabel(daily.at(-1)!.date) : ''}
                                            </span>
                                        </div>
                                    </div>
                                    {/* The one day summary (PUB-16): hover, focus and click
                                        all select the day, so no tooltip repeats this text. */}
                                    <p
                                        className="mt-2 min-h-10 text-xs leading-5 text-muted-foreground"
                                        aria-live="polite">
                                        {displayDay
                                            ? m.delivery_day_label({
                                                  date: dayLabel(displayDay.date),
                                                  published: formatMessageNumber(
                                                      displayDay.published
                                                  ),
                                                  failed: formatMessageNumber(displayDay.failed),
                                                  ambiguous: displayDay.ambiguous,
                                              })
                                            : ''}
                                    </p>
                                </div>
                            ) : null}
                            {destinations.length ? (
                                <div className="min-w-0 rounded-lg border border-border bg-surface-raised p-4">
                                    <h3 className="mb-3 text-sm font-medium">
                                        {m.delivery_by_destination()}
                                    </h3>
                                    <table
                                        className="w-full table-fixed text-start text-sm"
                                        data-delivery-destinations>
                                        <thead className="[&_th]:break-words">
                                            <tr className="text-xs text-muted-foreground">
                                                <th scope="col" className="w-1/4 pb-2 font-normal">
                                                    {m.delivery_destination()}
                                                </th>
                                                <th
                                                    scope="col"
                                                    className="pb-2 ps-2 text-end font-normal">
                                                    {m.delivery_published()}
                                                </th>
                                                <th
                                                    scope="col"
                                                    className="pb-2 ps-2 text-end font-normal">
                                                    {m.delivery_failed()}
                                                </th>
                                                <th
                                                    scope="col"
                                                    className="pb-2 ps-2 text-end font-normal">
                                                    {m.delivery_ambiguous()}
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {destinations.map((row, index) => (
                                                <tr
                                                    key={row.channelId ?? `unknown-${index}`}
                                                    className="border-t border-border">
                                                    <th
                                                        scope="row"
                                                        className="max-w-48 break-words py-3 font-normal">
                                                        {row.name ??
                                                            m.delivery_retired_destination()}
                                                    </th>
                                                    <td className="py-3 ps-2 text-end tabular-nums">
                                                        {formatNumber(row.published, locale)}
                                                    </td>
                                                    <td className="py-3 ps-2 text-end tabular-nums">
                                                        {formatNumber(row.failed, locale)}
                                                    </td>
                                                    <td className="py-3 ps-2 text-end tabular-nums">
                                                        {formatNumber(row.ambiguous, locale)}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                </>
            ) : null}
        </section>
    )
}
