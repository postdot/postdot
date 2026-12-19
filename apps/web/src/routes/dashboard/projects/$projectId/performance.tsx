import { buttonVariants } from '@postdot/ui/components/button'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'

import { PageFrame } from '@/components/page-frame'
import { PublicationPerformancePage } from '@/components/publication-performance-page'
import { api } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { projectQueryKeys } from '@/lib/project-realtime'
import {
    parsePerformanceTagSelection,
    parseDeliveryAnalyticsPeriod,
    parseDeliveryAnalyticsChannel,
} from '@/lib/publication-performance-search'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

const PublicationEngagementHistory = lazy(() =>
    import('@/components/publication-engagement-history').then(module => ({
        default: module.PublicationEngagementHistory,
    }))
)

export const Route = createFileRoute('/dashboard/projects/$projectId/performance')({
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
            days: parseDeliveryAnalyticsPeriod(search.days),
            deliveryChannel: parseDeliveryAnalyticsChannel(search.deliveryChannel),
            deliveryCampaign: parseDeliveryAnalyticsChannel(search.deliveryCampaign),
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
    const {
        tagIds,
        days,
        deliveryChannel,
        deliveryCampaign,
        publicationId,
        provider,
        metric,
        from,
        to,
    } = Route.useSearch()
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
        <PublicationPerformancePage
            initialTagIds={tagIds ?? []}
            deliveryDays={days}
            deliveryChannel={deliveryChannel}
            deliveryCampaign={deliveryCampaign}
        />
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
                        tagIds: undefined,
                        days: 30,
                        deliveryChannel: undefined,
                        deliveryCampaign: undefined,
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
