import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@postdot/ui/components/tabs'
import { toast } from '@postdot/ui/components/toast'
import { AddIcon } from '@solar-icons/react/linear/add'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import {
    useInfiniteQuery,
    useMutation,
    useQueries,
    useQuery,
    useQueryClient,
} from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { DeliveryAnalyticsDashboard } from '@/components/delivery-analytics-dashboard'
import { EmptyState } from '@/components/empty-state'
import { ActiveFilters, type FilterGroup, FilterMenu } from '@/components/filter-controls'
import { PageFrame } from '@/components/page-frame'
import { PerformanceSectionHeader } from '@/components/performance-section-header'
import { QueryErrorState } from '@/components/query-error-state'
import { api, formatApiError, type ProviderAnalyticsItem, type PublicationSummary } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { getBrowserTimeZone } from '@/lib/date-time'
import { formatDate as formatLocalizedDate, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { projectQueryKeys } from '@/lib/project-realtime'
import { sortProjectTags, useProjectTagCatalog } from '@/lib/project-tags'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import {
    createPerformanceProviderBatches,
    performanceProviderForChannel as analyticsProvider,
    groupPerformancePublications,
    groupLatestObservations,
    normalizePerformanceTagSelection,
    performanceTagSelectionKey,
    performanceTagSelectionLimit,
} from '@/lib/publication-performance'
import { readPerformanceCsv } from '@/lib/publication-performance-export'
import type { DeliveryAnalyticsPeriod } from '@/lib/publication-performance-search'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

const PublicationEngagementHistory = lazy(() =>
    import('./publication-engagement-history').then(module => ({
        default: module.PublicationEngagementHistory,
    }))
)

type AnalyticsProvider = string
type MetricKey = string

function availabilityMessage(
    availability: ProviderAnalyticsItem['availability'],
    disabledHelp?: () => string
): string {
    switch (availability) {
        case 'not_configured':
            return m.performance_status_not_configured()
        case 'not_authorized':
        case 'blocked':
            return m.performance_status_not_authorized()
        case 'rate_limited':
            return m.performance_status_rate_limited()
        case 'not_found':
            return m.performance_status_not_found()
        case 'disabled':
            return disabledHelp?.() ?? m.performance_status_temporarily_unavailable()
        case 'temporarily_unavailable':
            return m.performance_status_temporarily_unavailable()
        case 'invalid_response':
        case 'partial_response':
            return m.performance_status_invalid_response()
        case 'not_reported':
        case 'not_supported':
            return m.performance_status_default()
        case 'measured':
            return ''
    }
}

function collectProviderAnalytics(
    provider: AnalyticsProvider,
    projectId: string,
    channelId: string,
    publicationId: string
) {
    const capability = providerRegistry.get(provider)?.analytics
    if (!capability) throw new Error('Provider analytics capability is unavailable')
    return capability.collect(api, projectId, channelId, publicationId)
}

function collectAccountAnalytics(
    provider: AnalyticsProvider,
    projectId: string,
    channelId: string
) {
    const capability = providerRegistry.get(provider)?.analytics
    if (!capability?.collectAccount) {
        throw new Error('Provider account analytics capability is unavailable')
    }
    return capability.collectAccount(api, projectId, channelId)
}

function listLatestAccountAnalytics(
    provider: AnalyticsProvider,
    projectId: string,
    channelId: string
) {
    const capability = providerRegistry.get(provider)?.analytics
    if (!capability?.listAccountLatest) {
        throw new Error('Provider account analytics reader is unavailable')
    }
    return capability.listAccountLatest(api, projectId, channelId)
}

function latestObservationsByMetric(observations: readonly ProviderAnalyticsItem[]) {
    const byMetric = new Map<string, ProviderAnalyticsItem>()
    for (const observation of observations) {
        if (observation.subjectType !== 'account') continue
        const current = byMetric.get(observation.metricName)
        if (
            current === undefined ||
            observation.fetchedAt > current.fetchedAt ||
            (observation.fetchedAt === current.fetchedAt && observation.id > current.id)
        ) {
            byMetric.set(observation.metricName, observation)
        }
    }
    return byMetric
}

function listLatestProviderAnalytics(
    provider: AnalyticsProvider,
    projectId: string,
    publicationIds: readonly string[]
) {
    const capability = providerRegistry.get(provider)?.analytics
    if (!capability) throw new Error('Provider analytics capability is unavailable')
    return capability.listLatest(api, projectId, publicationIds)
}

export function PublicationPerformancePage({
    initialTagIds = [],
    deliveryDays = 30,
    deliveryChannel,
    deliveryCampaign,
}: {
    readonly initialTagIds?: readonly string[]
    readonly deliveryDays?: DeliveryAnalyticsPeriod
    readonly deliveryChannel?: string
    readonly deliveryCampaign?: string
}) {
    const [view, setView] = useState('engagement')
    const { locale } = useLanguage()
    const { channels, connections, project, projectRole } = useProjectDashboard()
    const queryClient = useQueryClient()
    const navigate = useNavigate({ from: '/dashboard/projects/$projectId/report' })
    const [historyPublicationId, setHistoryPublicationId] = useState<string | null>(null)
    const [refreshErrors, setRefreshErrors] = useState<Record<string, string>>({})
    const [accountRefreshErrors, setAccountRefreshErrors] = useState<Record<string, string>>({})
    const canRefresh = projectRole === 'owner' || projectRole === 'editor'
    const [tagIds, setTagIds] = useState<string[]>(() =>
        normalizePerformanceTagSelection(initialTagIds)
    )
    const initialTagIdsKey = initialTagIds.join('\u0000')
    useEffect(() => {
        setTagIds(
            normalizePerformanceTagSelection(
                initialTagIdsKey === '' ? [] : initialTagIdsKey.split('\u0000')
            )
        )
    }, [initialTagIdsKey])
    const selectedTagIds = useMemo(() => normalizePerformanceTagSelection(tagIds), [tagIds])
    const [exportState, setExportState] = useState<'idle' | 'pending' | 'failed'>('idle')
    const exportAbort = useRef<AbortController | null>(null)
    const exportTagKey = performanceTagSelectionKey(selectedTagIds)
    useEffect(() => {
        setExportState('idle')
        return () => {
            exportAbort.current?.abort()
        }
    }, [project.id, exportTagKey])
    const tagCatalogQuery = useProjectTagCatalog(project.id)
    const catalogTags = tagCatalogQuery.data?.tags ?? []
    const publicationsQuery = useInfiniteQuery({
        queryKey: [
            ...projectQueryKeys.publicationQueues(project.id),
            'performance',
            performanceTagSelectionKey(selectedTagIds),
        ],
        queryFn: ({ pageParam }) =>
            api.listPublications(project.id, {
                cursor: pageParam,
                limit: 100,
                sort: 'updated_desc',
                tagIds: selectedTagIds.length > 0 ? selectedTagIds : undefined,
            }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: page => page.nextCursor ?? undefined,
        staleTime: 30_000,
        refetchInterval: 30_000,
        retry: 1,
    })
    const channelsById = new Map(channels.map(channel => [channel.id, channel]))
    const connectionsByChannelId = new Map(
        connections.map(connection => [connection.channelId, connection])
    )
    const accountChannels = channels.flatMap(channel => {
        if (channel.state !== 'active') return []
        if (!connectionsByChannelId.has(channel.id)) return []
        const provider = analyticsProvider(channel)
        if (provider === null) return []
        const capability = providerRegistry.get(provider)?.analytics
        if (
            !capability?.accountMetrics ||
            capability.accountMetrics.length === 0 ||
            !capability.listAccountLatest ||
            !capability.collectAccount
        ) {
            return []
        }
        return [{ channel, provider, capability }]
    })
    const accountQueries = useQueries({
        queries: accountChannels.map(entry => ({
            queryKey: [
                ...projectQueryKeys.providerAnalytics(project.id, entry.provider),
                'account',
                entry.channel.id,
            ],
            queryFn: () => listLatestAccountAnalytics(entry.provider, project.id, entry.channel.id),
            staleTime: 30_000,
            refetchInterval: 30_000,
            retry: 1,
        })),
    })
    const nothingCollectedAccounts = new Set<string>()
    accountChannels.forEach((entry, index) => {
        const query = accountQueries[index]
        const connection = connectionsByChannelId.get(entry.channel.id) ?? null
        const needsReconnect = Boolean(entry.capability.requiresReconnectForInsights?.(connection))
        const metricMap = latestObservationsByMetric(query?.data?.observations ?? [])
        const unavailable = [...metricMap.values()].find(
            observation => observation.availability !== 'measured'
        )
        const showReconnectNotice = needsReconnect || unavailable?.availability === 'not_authorized'
        if (
            (entry.capability.accountMetrics?.length ?? 0) > 0 &&
            metricMap.size === 0 &&
            query?.isPending !== true &&
            query?.isError !== true &&
            !showReconnectNotice
        ) {
            nothingCollectedAccounts.add(entry.channel.id)
        }
    })
    const accountRefreshMutation = useMutation<
        unknown,
        Error,
        { provider: AnalyticsProvider; channelId: string }
    >({
        mutationFn: input => collectAccountAnalytics(input.provider, project.id, input.channelId),
        onMutate: input => {
            setAccountRefreshErrors(current => {
                const next = { ...current }
                delete next[input.channelId]
                return next
            })
        },
        onError: (error, input) => {
            setAccountRefreshErrors(current => ({
                ...current,
                [input.channelId]: formatApiError(error),
            }))
        },
        onSuccess: async (_response, input) => {
            await queryClient.invalidateQueries({
                queryKey: projectQueryKeys.providerAnalytics(project.id, input.provider),
            })
        },
    })
    const matchedPublications =
        publicationsQuery.data?.pages.flatMap(page => page.publications) ?? []
    const publications = matchedPublications.filter(
        publication =>
            publication.state === 'published' &&
            analyticsProvider(channelsById.get(publication.channelId)) !== null
    )
    const hasPublishedInLoaded = matchedPublications.some(
        publication => publication.state === 'published'
    )
    const publishedHistoryQuery = useQuery({
        queryKey: [...projectQueryKeys.publicationQueues(project.id), 'performance-history'],
        queryFn: () =>
            api.listPublications(project.id, {
                state: 'published',
                limit: 1,
                // One row answers; the counts would read the whole project.
                includeSummary: false,
            }),
        enabled: publicationsQuery.isSuccess && !hasPublishedInLoaded,
        staleTime: 30_000,
        refetchInterval: 30_000,
    })
    const neverPublished =
        !hasPublishedInLoaded &&
        publishedHistoryQuery.isSuccess &&
        publishedHistoryQuery.data.publications.length === 0
    const hasActiveTagFilter =
        selectedTagIds.length > 0 && !neverPublished && !publicationsQuery.hasNextPage
    const groups = groupPerformancePublications(publications)
    const batches = createPerformanceProviderBatches(
        publications.map(publication => ({
            publicationId: publication.id,
            provider: analyticsProvider(channelsById.get(publication.channelId))!,
        }))
    )
    const analyticsQueries = useQueries({
        queries: batches.map(batch => ({
            queryKey: [
                ...projectQueryKeys.providerAnalytics(project.id, batch.provider),
                'latest',
                ...batch.publicationIds,
            ],
            queryFn: () =>
                listLatestProviderAnalytics(batch.provider, project.id, batch.publicationIds),
            staleTime: 30_000,
            refetchInterval: 30_000,
            retry: 1,
        })),
    })
    const readsByPublication = new Map(
        batches.flatMap((batch, index) =>
            batch.publicationIds.map(id => [id, analyticsQueries[index]!] as const)
        )
    )
    const latestObservations = groupLatestObservations(
        analyticsQueries.flatMap(query => query.data?.observations ?? [])
    )
    // A row with no reading yet says so once, on that row, instead of listing
    // every metric name followed by a dash.
    const nothingCollectedPublications = new Set<string>()
    for (const publication of publications) {
        const channel = channelsById.get(publication.channelId)
        const provider = analyticsProvider(channel)
        if (provider === null) continue
        const capability = providerRegistry.get(provider)?.analytics
        const connection = connectionsByChannelId.get(publication.channelId) ?? null
        const needsReconnect = Boolean(capability?.requiresReconnectForInsights?.(connection))
        const observations = latestObservations.get(publication.id) ?? new Map()
        const unavailable = [...observations.values()].find(
            observation => observation.availability !== 'measured'
        )
        const showReconnectNotice = needsReconnect || unavailable?.availability === 'not_authorized'
        const read = readsByPublication.get(publication.id)
        if (
            (capability?.metrics.length ?? 0) > 0 &&
            observations.size === 0 &&
            read?.isPending !== true &&
            read?.isError !== true &&
            !showReconnectNotice
        ) {
            nothingCollectedPublications.add(publication.id)
        }
    }
    const refreshMutation = useMutation<
        unknown,
        Error,
        { provider: AnalyticsProvider; channelId: string; publicationId: string }
    >({
        mutationFn: (input: {
            provider: AnalyticsProvider
            channelId: string
            publicationId: string
        }) =>
            collectProviderAnalytics(
                input.provider,
                project.id,
                input.channelId,
                input.publicationId
            ),
        onMutate: input => {
            setRefreshErrors(current => {
                const next = { ...current }
                delete next[input.publicationId]
                return next
            })
        },
        onError: (error, input) => {
            setRefreshErrors(current => ({
                ...current,
                [input.publicationId]: formatApiError(error),
            }))
        },
        onSuccess: async (_response, input) => {
            await queryClient.invalidateQueries({
                queryKey: projectQueryKeys.providerAnalytics(project.id, input.provider),
            })
        },
    })

    async function exportCsv() {
        exportAbort.current?.abort()
        const controller = new AbortController()
        exportAbort.current = controller
        setExportState('pending')
        const exportedAt = Date.now()
        try {
            const csv = await readPerformanceCsv(
                {
                    projectId: project.id,
                    tagIds: selectedTagIds,
                    channels,
                    signal: controller.signal,
                    exportedAt,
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
            setExportState('idle')
            toast.add({ title: m.performance_export_done(), type: 'success' })
        } catch {
            if (!controller.signal.aborted) setExportState('failed')
        } finally {
            if (exportAbort.current === controller) exportAbort.current = null
        }
    }

    function formatDate(timestamp: number): string {
        return formatLocalizedDate(timestamp, getBrowserTimeZone(), locale)
    }

    function handleTagChange(nextTagIds: string[]) {
        const normalized = normalizePerformanceTagSelection(nextTagIds)
        setTagIds(normalized)
        void navigate({
            search: current => ({
                ...current,
                tagIds: normalized.length > 0 ? normalized : undefined,
            }),
        })
    }

    const sortedCatalogTags = sortProjectTags(catalogTags)
    const catalogTagIds = new Set(sortedCatalogTags.map(tag => tag.id))
    const tagGroup: FilterGroup = {
        id: 'tags',
        label: m.taxonomy_tags(),
        limit: performanceTagSelectionLimit,
        limitNote: m.performance_tag_filter_limit_reached({
            count: formatMessageNumber(performanceTagSelectionLimit),
        }),
        multiple: true,
        onChange: handleTagChange,
        options: [
            ...sortedCatalogTags
                .filter(tag => tag.state === 'active')
                .map(tag => ({ label: tag.name, value: tag.id })),
            ...sortedCatalogTags
                .filter(tag => tag.state === 'archived')
                .map(tag => ({ hint: m.common_archived(), label: tag.name, value: tag.id })),
            ...selectedTagIds
                .filter(tagId => !catalogTagIds.has(tagId))
                .map(tagId => ({
                    label: m.performance_tag_filter_unavailable_tag(),
                    value: tagId,
                })),
        ],
        selected: selectedTagIds,
    }

    // The export ships the saved engagement readings that the tags narrow, so it sits with them
    // instead of in the page header, which never said what it exported (audit R1).
    const showExport = !(
        publicationsQuery.isSuccess &&
        publications.length === 0 &&
        !publicationsQuery.hasNextPage
    )
    const showTagFilter =
        !tagCatalogQuery.isPending && (catalogTags.length > 0 || selectedTagIds.length > 0)
    const showEngagementSection =
        !neverPublished && (hasPublishedInLoaded || !publishedHistoryQuery.isPending)
    // Exporting is rare next to reading the numbers, so it sits in the overflow
    // menu instead of the toolbar; cancelling joins it while an export runs.
    const exportControls = (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <IconButton
                        label={m.performance_more_actions()}
                        variant="outline"
                        aria-busy={exportState === 'pending'}>
                        <MenuDotsIcon aria-hidden="true" />
                    </IconButton>
                }
            />
            <DropdownMenuContent align="end">
                <DropdownMenuItem
                    disabled={
                        exportState === 'pending' ||
                        publicationsQuery.isPending ||
                        publicationsQuery.isError
                    }
                    onClick={() => void exportCsv()}>
                    {exportState === 'pending'
                        ? m.performance_export_pending()
                        : m.performance_export_csv()}
                </DropdownMenuItem>
                {exportState === 'pending' ? (
                    <DropdownMenuItem
                        onClick={() => {
                            exportAbort.current?.abort()
                            setExportState('idle')
                        }}>
                        {m.performance_export_cancel()}
                    </DropdownMenuItem>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    )

    function renderPublication(publication: PublicationSummary) {
        const channel = channelsById.get(publication.channelId)
        const provider = analyticsProvider(channel)
        const capability = provider === null ? undefined : providerRegistry.get(provider)?.analytics
        const connection = connectionsByChannelId.get(publication.channelId) ?? null
        const needsReconnect = Boolean(capability?.requiresReconnectForInsights?.(connection))
        const metricObservations =
            provider === null
                ? new Map<string, ProviderAnalyticsItem>()
                : (latestObservations.get(publication.id) ?? new Map())
        const metrics: readonly { key: MetricKey; label: () => string }[] =
            capability?.metrics ?? []
        const read = readsByPublication.get(publication.id)
        const latestFetch = [...metricObservations.values()].reduce<number | null>(
            (latest, observation) =>
                latest === null || observation.fetchedAt > latest ? observation.fetchedAt : latest,
            null
        )
        const unavailable = [...metricObservations.values()].find(
            observation => observation.availability !== 'measured'
        )
        const showReconnectNotice = needsReconnect || unavailable?.availability === 'not_authorized'
        const nothingCollected = nothingCollectedPublications.has(publication.id)
        // Metric names are listed only when a reading exists, and then only the
        // measures that have a value (a real zero counts).
        const measuredMetrics = metrics.flatMap(metric => {
            const observation = metricObservations.get(metric.key)
            return observation?.availability === 'measured' && observation.value !== null
                ? [{ key: metric.key, label: metric.label(), value: observation.value }]
                : []
        })
        const status: ReactNode =
            provider === null ? (
                m.performance_status_not_supported()
            ) : showReconnectNotice ? (
                <>
                    {m.performance_reconnect_for_insights()}{' '}
                    <Link
                        to="/dashboard/projects/$projectId/channels"
                        params={{ projectId: project.id }}
                        className="font-medium text-primary hover:underline">
                        {m.performance_reconnect_action()}
                    </Link>
                </>
            ) : read?.isPending ? (
                m.common_loading()
            ) : read?.isError ? (
                m.performance_read_failed()
            ) : read?.data?.hasMore ? (
                m.performance_read_incomplete()
            ) : unavailable === undefined ? (
                latestFetch === null ? null : (
                    m.performance_updated_at({
                        date: formatDate(latestFetch),
                    })
                )
            ) : (
                availabilityMessage(unavailable.availability, capability?.disabledHelp)
            )
        const isRefreshing =
            refreshMutation.isPending && refreshMutation.variables?.publicationId === publication.id

        return (
            <article
                key={publication.id}
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2.5 hover:bg-surface-hover"
                data-performance-publication={publication.id}>
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <Link
                        to="/dashboard/projects/$projectId/publications/$publicationId"
                        params={{ projectId: project.id, publicationId: publication.id }}
                        className="min-w-0 break-words text-sm font-medium text-foreground hover:text-primary">
                        {publication.channelName}
                    </Link>
                    {publication.publishedAt === null ? null : (
                        <span className="shrink-0 text-xs text-muted-foreground">
                            {formatDate(publication.publishedAt)}
                        </span>
                    )}
                </div>
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
                    {measuredMetrics.length > 0 ? (
                        measuredMetrics.map(metric => (
                            <span
                                key={metric.key}
                                className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
                                <span className="text-xs text-muted-foreground">
                                    {metric.label}
                                </span>
                                <span className="text-sm font-medium tabular-nums">
                                    {formatNumber(metric.value, locale)}
                                </span>
                            </span>
                        ))
                    ) : nothingCollected ? (
                        <span className="text-xs text-muted-foreground">
                            {m.performance_no_reading_yet()}
                        </span>
                    ) : null}
                    {status === null ? null : (
                        <span className="min-w-0 text-xs text-muted-foreground">{status}</span>
                    )}
                </div>
                <div className="flex min-w-0 items-center gap-1">
                    {provider !== null && !needsReconnect && !nothingCollected ? (
                        <Button
                            variant="ghost"
                            size="sm"
                            aria-expanded={historyPublicationId === publication.id}
                            aria-controls={`engagement-history-${publication.id}`}
                            onClick={() =>
                                setHistoryPublicationId(current =>
                                    current === publication.id ? null : publication.id
                                )
                            }>
                            {m.engagement_history()}
                        </Button>
                    ) : null}
                    {canRefresh && provider !== null && !needsReconnect ? (
                        <IconButton
                            label={`${m.performance_refresh()}: ${publication.channelName}`}
                            disabled={refreshMutation.isPending}
                            onClick={() =>
                                refreshMutation.mutate({
                                    provider,
                                    channelId: publication.channelId,
                                    publicationId: publication.id,
                                })
                            }
                            size="icon"
                            className="size-11 page-sm:h-7 page-sm:w-auto page-sm:gap-1 page-sm:px-2.5"
                            variant="ghost">
                            <RefreshIcon
                                aria-hidden="true"
                                className={isRefreshing ? 'animate-spin' : undefined}
                            />
                            <span className="hidden page-sm:inline">
                                {isRefreshing
                                    ? m.performance_refreshing()
                                    : m.performance_refresh()}
                            </span>
                        </IconButton>
                    ) : null}
                </div>
                {refreshErrors[publication.id] !== undefined ? (
                    <p role="alert" className="basis-full text-xs leading-5 text-state-failed">
                        {m.performance_refresh_failed()} {refreshErrors[publication.id]}
                    </p>
                ) : null}
                {provider !== null && historyPublicationId === publication.id ? (
                    <div id={`engagement-history-${publication.id}`} className="min-w-0 basis-full">
                        <Suspense
                            fallback={
                                <SkeletonRegion
                                    className="grid gap-2 pt-2"
                                    label={m.common_loading()}>
                                    <Skeleton className="h-8 w-40 rounded-md" />
                                    <Skeleton className="h-24 w-full rounded-lg" />
                                </SkeletonRegion>
                            }>
                            <PublicationEngagementHistory
                                key={`${provider}:${publication.id}`}
                                projectId={project.id}
                                publicationId={publication.id}
                                provider={provider}
                                timeZone={project.timeZone}
                            />
                        </Suspense>
                    </div>
                ) : null}
            </article>
        )
    }

    return (
        <PageFrame title={m.performance_title()}>
            <Tabs value={view} onValueChange={value => setView(String(value))}>
                <TabsList variant="line" aria-label={m.performance_title()}>
                    <TabsTrigger value="engagement">{m.delivery_engagement_title()}</TabsTrigger>
                    <TabsTrigger value="publishing">{m.delivery_title()}</TabsTrigger>
                </TabsList>
                <TabsContent value="publishing">
                    <DeliveryAnalyticsDashboard
                        days={deliveryDays}
                        channelId={deliveryChannel}
                        campaignId={deliveryCampaign}
                        neverPublished={neverPublished}
                    />
                </TabsContent>
                <TabsContent value="engagement">
                    {exportState === 'failed' ? (
                        <p role="alert" className="mt-2 text-sm text-state-failed">
                            {m.performance_export_failed()}
                        </p>
                    ) : null}
                    {accountChannels.length > 0 ? (
                        <section aria-labelledby="performance-accounts-heading" className="mt-6">
                            <h2 id="performance-accounts-heading" className="text-lg font-semibold">
                                {m.performance_accounts_title()}
                            </h2>
                            <div className="mt-3 divide-y divide-border/60">
                                {accountChannels.map((entry, index) => {
                                    const query = accountQueries[index]
                                    const connection =
                                        connectionsByChannelId.get(entry.channel.id) ?? null
                                    const needsReconnect = Boolean(
                                        entry.capability.requiresReconnectForInsights?.(connection)
                                    )
                                    const metricMap = latestObservationsByMetric(
                                        query?.data?.observations ?? []
                                    )
                                    const latestFetch = [...metricMap.values()].reduce<
                                        number | null
                                    >(
                                        (latest, observation) =>
                                            latest === null || observation.fetchedAt > latest
                                                ? observation.fetchedAt
                                                : latest,
                                        null
                                    )
                                    const unavailable = [...metricMap.values()].find(
                                        observation => observation.availability !== 'measured'
                                    )
                                    const showReconnectNotice =
                                        needsReconnect ||
                                        unavailable?.availability === 'not_authorized'
                                    const nothingCollected = nothingCollectedAccounts.has(
                                        entry.channel.id
                                    )
                                    const measuredAccountMetrics = (
                                        entry.capability.accountMetrics ?? []
                                    ).flatMap(metric => {
                                        const observation = metricMap.get(metric.key)
                                        return observation?.availability === 'measured' &&
                                            observation.value !== null
                                            ? [
                                                  {
                                                      key: metric.key,
                                                      label: metric.label(),
                                                      value: observation.value,
                                                  },
                                              ]
                                            : []
                                    })
                                    const accountStatus: ReactNode = showReconnectNotice ? (
                                        <>
                                            {m.performance_reconnect_for_insights()}{' '}
                                            <Link
                                                to="/dashboard/projects/$projectId/channels"
                                                params={{ projectId: project.id }}
                                                className="font-medium text-primary hover:underline">
                                                {m.performance_reconnect_action()}
                                            </Link>
                                        </>
                                    ) : query?.isPending ? (
                                        m.common_loading()
                                    ) : query?.isError ? (
                                        m.performance_read_failed()
                                    ) : unavailable === undefined ? (
                                        latestFetch === null ? null : (
                                            m.performance_updated_at({
                                                date: formatDate(latestFetch),
                                            })
                                        )
                                    ) : (
                                        availabilityMessage(
                                            unavailable.availability,
                                            entry.capability.disabledHelp
                                        )
                                    )
                                    const isRefreshing =
                                        accountRefreshMutation.isPending &&
                                        accountRefreshMutation.variables?.channelId ===
                                            entry.channel.id
                                    return (
                                        <article
                                            key={entry.channel.id}
                                            data-performance-account={entry.channel.id}
                                            className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2.5 hover:bg-surface-hover">
                                            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                                                <p className="min-w-0 break-words text-sm font-medium text-foreground">
                                                    {entry.channel.name}
                                                </p>
                                            </div>
                                            <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
                                                {measuredAccountMetrics.length > 0 ? (
                                                    measuredAccountMetrics.map(metric => (
                                                        <span
                                                            key={metric.key}
                                                            className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
                                                            <span className="text-xs text-muted-foreground">
                                                                {metric.label}
                                                            </span>
                                                            <span className="text-sm font-medium tabular-nums">
                                                                {formatNumber(metric.value, locale)}
                                                            </span>
                                                        </span>
                                                    ))
                                                ) : nothingCollected ? (
                                                    <span className="text-xs text-muted-foreground">
                                                        {m.performance_no_reading_yet()}
                                                    </span>
                                                ) : null}
                                                {accountStatus === null ? null : (
                                                    <span className="min-w-0 text-xs text-muted-foreground">
                                                        {accountStatus}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="flex min-w-0 items-center gap-1">
                                                {canRefresh && !needsReconnect ? (
                                                    <IconButton
                                                        label={`${m.performance_refresh()}: ${entry.channel.name}`}
                                                        disabled={accountRefreshMutation.isPending}
                                                        onClick={() =>
                                                            accountRefreshMutation.mutate({
                                                                provider: entry.provider,
                                                                channelId: entry.channel.id,
                                                            })
                                                        }
                                                        size="icon"
                                                        className="size-11 page-sm:h-7 page-sm:w-auto page-sm:gap-1 page-sm:px-2.5"
                                                        variant="ghost">
                                                        <RefreshIcon
                                                            aria-hidden="true"
                                                            className={
                                                                isRefreshing
                                                                    ? 'animate-spin'
                                                                    : undefined
                                                            }
                                                        />
                                                        <span className="hidden page-sm:inline">
                                                            {isRefreshing
                                                                ? m.performance_refreshing()
                                                                : m.performance_refresh()}
                                                        </span>
                                                    </IconButton>
                                                ) : null}
                                            </div>
                                            {accountRefreshErrors[entry.channel.id] !==
                                            undefined ? (
                                                <p
                                                    role="alert"
                                                    className="basis-full text-xs leading-5 text-state-failed">
                                                    {m.performance_refresh_failed()}{' '}
                                                    {accountRefreshErrors[entry.channel.id]}
                                                </p>
                                            ) : null}
                                        </article>
                                    )
                                })}
                            </div>
                        </section>
                    ) : null}
                    <section
                        aria-label={m.delivery_engagement_title()}
                        className="min-w-0"
                        data-performance-engagement>
                        {showEngagementSection ? (
                            <div className="mt-6">
                                <PerformanceSectionHeader
                                    heading={m.performance_grouped_description()}
                                    headingId="performance-engagement-heading">
                                    {tagCatalogQuery.isError ? (
                                        <div className="flex flex-wrap items-center gap-2">
                                            <p role="alert" className="text-xs text-state-failed">
                                                {m.performance_tag_filter_catalog_failed()}
                                            </p>
                                            <Button
                                                onClick={() => void tagCatalogQuery.refetch()}
                                                size="sm"
                                                variant="ghost">
                                                {m.common_retry()}
                                            </Button>
                                        </div>
                                    ) : null}
                                    {showTagFilter ? <FilterMenu groups={[tagGroup]} /> : null}
                                    {showExport ? exportControls : null}
                                </PerformanceSectionHeader>
                                {!tagCatalogQuery.isPending ? (
                                    <div className="mt-3 empty:hidden">
                                        <ActiveFilters groups={[tagGroup]} />
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                        {publicationsQuery.isError ? (
                            <QueryErrorState
                                className="mt-4"
                                onRetry={() => void publicationsQuery.refetch()}
                            />
                        ) : publicationsQuery.isPending ||
                          (!hasPublishedInLoaded && publishedHistoryQuery.isPending) ? (
                            <SkeletonRegion
                                className="mt-4 divide-y divide-border/60 rounded-lg border border-border"
                                label={m.common_loading()}>
                                {[0, 1, 2, 3].map(row => (
                                    <div key={row} className="flex items-center gap-3 p-3">
                                        <Skeleton className="size-8 shrink-0 rounded-md" />
                                        <div className="grid flex-1 gap-2">
                                            <Skeleton className="h-3.5 w-2/3" />
                                            <Skeleton className="h-3 w-1/3" />
                                        </div>
                                    </div>
                                ))}
                            </SkeletonRegion>
                        ) : publications.length === 0 ? (
                            <EmptyState
                                className="mt-4"
                                description={
                                    hasActiveTagFilter
                                        ? m.performance_tag_filter_no_matches_description()
                                        : m.performance_never_published_description()
                                }
                                illustration="data"
                                title={
                                    hasActiveTagFilter
                                        ? m.performance_tag_filter_no_matches_title()
                                        : m.performance_empty_title()
                                }
                                action={
                                    hasActiveTagFilter ? (
                                        <Button
                                            onClick={() => handleTagChange([])}
                                            size="sm"
                                            variant="ghost">
                                            {m.taxonomy_clear_tags()}
                                        </Button>
                                    ) : publicationsQuery.hasNextPage ? (
                                        <Button
                                            aria-busy={publicationsQuery.isFetchingNextPage}
                                            disabled={publicationsQuery.isFetchingNextPage}
                                            onClick={() => void publicationsQuery.fetchNextPage()}
                                            size="sm"
                                            variant="ghost">
                                            {m.performance_load_more()}
                                        </Button>
                                    ) : canRefresh ? (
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
                            />
                        ) : (
                            <>
                                {analyticsQueries.some(query => query.isError) ? (
                                    <QueryErrorState
                                        className="mb-3"
                                        onRetry={() => {
                                            for (const query of analyticsQueries) {
                                                if (query.isError) void query.refetch()
                                            }
                                        }}
                                    />
                                ) : null}
                                <div className="mt-4">
                                    {groups.map(group => (
                                        <section
                                            key={group.postId}
                                            className="pb-6"
                                            aria-labelledby={`performance-post-${group.postId}`}
                                            data-performance-post={group.postId}>
                                            <h3
                                                id={`performance-post-${group.postId}`}
                                                className="break-words text-sm font-medium">
                                                <Link
                                                    to="/dashboard/projects/$projectId/posts/$postId"
                                                    params={{
                                                        projectId: project.id,
                                                        postId: group.postId,
                                                    }}
                                                    className="hover:text-primary">
                                                    {publicationIdentityLabel(
                                                        group.publications[0]!
                                                    )}
                                                </Link>
                                            </h3>
                                            <div className="divide-y divide-border/60">
                                                {group.publications.map(renderPublication)}
                                            </div>
                                        </section>
                                    ))}
                                </div>
                                {publicationsQuery.hasNextPage ? (
                                    <div className="flex justify-center py-6">
                                        <Button
                                            aria-busy={publicationsQuery.isFetchingNextPage}
                                            disabled={publicationsQuery.isFetchingNextPage}
                                            onClick={() => void publicationsQuery.fetchNextPage()}
                                            variant="ghost">
                                            {m.performance_load_more()}
                                        </Button>
                                    </div>
                                ) : null}
                            </>
                        )}
                    </section>
                </TabsContent>
            </Tabs>
        </PageFrame>
    )
}
