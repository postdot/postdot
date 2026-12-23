import { buttonVariants } from '@postdot/ui/components/button'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'

import { PageFrame } from '@/components/page-frame'
import { ProjectPerformanceToolbar } from '@/components/performance/performance-toolbar'
import { ProjectPerformanceDashboard } from '@/components/performance/project-performance-dashboard'
import { api } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { performanceToolbarVisible } from '@/lib/performance-dashboard'
import { projectQueryKeys } from '@/lib/project-query-keys'
import {
    parseDeliveryAnalyticsChannel,
    parsePerformanceTagSelection,
    performancePeriod,
    type PerformancePeriod,
} from '@/lib/publication-performance-search'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

const PublicationEngagementHistory = lazy(() =>
    import('@/components/publication-engagement-history').then(module => ({
        default: module.PublicationEngagementHistory,
    }))
)

export const Route = createFileRoute('/dashboard/projects/$projectId/performance')({
    // The summary carries no tag or campaign filter; both live on the full report. A
    // bookmark written against the older Performance page keeps working by landing
    // there, with its tags, campaign, period and channel intact. A reading-history
    // deep link keeps its own precedence, as it does in the component below.
    beforeLoad: ({ params, search }) => {
        if (
            (search.tagIds !== undefined || search.deliveryCampaign !== undefined) &&
            search.publicationId === undefined
        ) {
            throw redirect({
                to: '/dashboard/projects/$projectId/report',
                params,
                search: {
                    tagIds: search.tagIds,
                    days: search.days,
                    deliveryChannel: search.deliveryChannel,
                    deliveryCampaign: search.deliveryCampaign,
                },
                replace: true,
            })
        }
    },
    validateSearch: (search: Record<string, unknown>) => {
        const { publicationId, provider, metric } = search
        const from = readTimestamp(search.from)
        const to = readTimestamp(search.to)
        const history =
            typeof publicationId === 'string' &&
            /^[A-Za-z0-9_-]{1,100}$/.test(publicationId) &&
            // Search validation runs in the entry bundle, so the registry check waits for render.
            typeof provider === 'string' &&
            /^[a-z][a-z0-9-]{0,31}$/.test(provider) &&
            typeof metric === 'string' &&
            /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(metric) &&
            (from === undefined || to === undefined || from < to)
                ? { publicationId, provider, metric, from, to }
                : {}
        return {
            ...history,
            tagIds: parsePerformanceTagSelection(search.tagIds),
            days: performancePeriod(search.days),
            deliveryChannel: parseDeliveryAnalyticsChannel(search.deliveryChannel),
            deliveryCampaign: parseDeliveryAnalyticsChannel(search.deliveryCampaign),
            compare:
                search.compare === false || search.compare === '0' ? (false as const) : undefined,
            /**
             * Draws the time axis newest-first. It exists so the right-to-left comparison can
             * be reproduced from a shipped build; the product default is left to right.
             */
            timeAxis: search.timeAxis === 'mirror' ? ('mirror' as const) : undefined,
        }
    },
    component: PerformanceRoute,
})

function readTimestamp(value: unknown) {
    const timestamp = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
    return typeof timestamp === 'number' && Number.isSafeInteger(timestamp) && timestamp >= 0
        ? timestamp
        : undefined
}

function PerformanceRoute() {
    const { days, deliveryChannel, compare, timeAxis, publicationId, provider, metric, from, to } =
        Route.useSearch()
    return publicationId &&
        provider &&
        metric &&
        providerRegistry.get(provider)?.analytics?.assistantHistory === true ? (
        <PerformanceHistory
            key={`${publicationId}:${provider}:${metric}:${from}:${to}`}
            publicationId={publicationId}
            provider={provider}
            metric={metric}
            from={from}
            to={to}
        />
    ) : (
        <PerformancePage
            days={days}
            compare={compare !== false}
            channelId={deliveryChannel ?? null}
            timeAxis={timeAxis ?? 'ltr'}
        />
    )
}

function PerformancePage({
    days,
    compare,
    channelId,
    timeAxis,
}: {
    readonly days: PerformancePeriod
    readonly compare: boolean
    readonly channelId: string | null
    readonly timeAxis: 'ltr' | 'mirror'
}) {
    const navigate = Route.useNavigate()
    const update = (search: Record<string, unknown>) =>
        void navigate({ search: current => ({ ...current, ...search }), replace: true })
    const { project } = useProjectDashboard()
    // The header period and comparison are view controls over the same record as the
    // dashboard row, so both answer to one history read: any publication ever, outside
    // the current period and channel filter (the report page reads the same key).
    const publishedHistoryQuery = useQuery({
        queryKey: [...projectQueryKeys.publicationQueues(project.id), 'performance-history'],
        queryFn: () =>
            api.listPublications(project.id, {
                state: 'published',
                limit: 1,
                // One row answers; the counts would read the whole project.
                includeSummary: false,
            }),
        staleTime: 30_000,
    })
    const hasPublishedHistory = publishedHistoryQuery.isSuccess
        ? publishedHistoryQuery.data.publications.length > 0
        : null
    const showToolbar = performanceToolbarVisible({
        hasPublishedHistory,
        hasActiveFilter: channelId !== null,
    })

    return (
        <PageFrame
            title={m.nav_performance()}
            action={
                showToolbar ? (
                    <ProjectPerformanceToolbar
                        days={days}
                        compare={compare}
                        onDaysChange={next => update({ days: next })}
                        onCompareChange={next => update({ compare: next ? undefined : false })}
                    />
                ) : undefined
            }>
            <ProjectPerformanceDashboard
                days={days}
                compare={compare}
                channelId={channelId}
                hasPublishedHistory={hasPublishedHistory}
                timeAxis={timeAxis}
                onCompareChange={next => update({ compare: next ? undefined : false })}
                onChannelChange={next => update({ deliveryChannel: next ?? undefined })}
            />
        </PageFrame>
    )
}

function PerformanceHistory({
    publicationId,
    provider,
    metric,
    from,
    to,
}: {
    readonly publicationId: string
    readonly provider: string
    readonly metric: string
    readonly from?: number
    readonly to?: number
}) {
    const { project } = useProjectDashboard()
    const query = useQuery({
        queryKey: projectQueryKeys.publicationEditor(project.id, publicationId),
        queryFn: () => api.getPublicationEditor(project.id, publicationId),
        retry: false,
    })
    const editor = query.data?.editor
    const knownMetric = providerRegistry
        .get(provider)
        ?.analytics?.metrics.some(item => item.key === metric)
    return (
        <PageFrame
            title={m.nav_performance()}
            action={
                <Link
                    className={buttonVariants({ variant: 'outline' })}
                    to="/dashboard/projects/$projectId/performance"
                    params={{ projectId: project.id }}
                    search={{
                        days: 30 as PerformancePeriod,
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
                    }}>
                    {m.common_clear()}
                </Link>
            }>
            <div className="mt-4 space-y-3">
                {query.isError || !knownMetric ? (
                    <p className="text-sm text-muted-foreground">
                        {m.assistant_display_unavailable()}
                    </p>
                ) : editor ? (
                    <>
                        <h2 className="text-sm font-medium wrap-break-word">
                            {editor.post.title ?? editor.channel.name}
                        </h2>
                        <Suspense fallback={<p role="status">{m.common_loading()}</p>}>
                            <PublicationEngagementHistory
                                projectId={project.id}
                                publicationId={publicationId}
                                provider={provider}
                                initialMetric={metric}
                                from={from}
                                to={to}
                                timeZone={project.timeZone}
                            />
                        </Suspense>
                    </>
                ) : (
                    <p role="status">{m.common_loading()}</p>
                )}
            </div>
        </PageFrame>
    )
}
