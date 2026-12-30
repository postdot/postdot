import {
    providerAnalyticsContractVersion,
    requireNonBlank,
    requireTimestamp,
    type ProviderAnalyticsAvailability,
    type ProviderAnalyticsObservation,
    type ProviderAnalyticsObservationInput,
} from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import {
    DAILYDEV_PROVIDER,
    createDailydevPublisher,
    dailydevPostMetricNames,
    type DailydevFetcher,
    type DailydevOperationFailure,
} from '@postdot/dailydev'
import type { ProviderAnalyticsStore } from '@postdot/db'

import type { PublisherRuntime } from '../../modules/publishers/runtime'

export interface DailydevAnalyticsCollectionResponse {
    readonly contractVersion: typeof providerAnalyticsContractVersion
    readonly projectId: string
    readonly provider: typeof DAILYDEV_PROVIDER
    readonly fetchedAt: number
    readonly inserted: number
    readonly duplicates: number
    readonly observations: readonly ProviderAnalyticsObservation[]
}

export interface DailydevAnalyticsServiceOptions {
    readonly providerAnalytics: ProviderAnalyticsStore
    readonly publisher: PublisherRuntime
    readonly fetcher?: DailydevFetcher
    readonly now?: () => number
}

export interface CollectDailydevAnalyticsRequest {
    readonly projectId: string
    readonly subjectId: string
    readonly channelId: string
    readonly publicationId: string
}

function availabilityForFailure(failure: DailydevOperationFailure): ProviderAnalyticsAvailability {
    if (failure.type === 'retryable_failure') {
        return failure.code === 'rate_limited' ? 'rate_limited' : 'temporarily_unavailable'
    }
    if (failure.type === 'permanent_failure') {
        switch (failure.code) {
            case 'authentication_required':
            case 'forbidden':
                return 'not_authorized'
            case 'not_found':
            case 'invalid_request':
                return 'not_found'
            case 'invalid_input':
                return 'invalid_response'
        }
    }
    return 'temporarily_unavailable'
}

export function createDailydevAnalyticsService(options: DailydevAnalyticsServiceOptions) {
    const dailydev = createDailydevPublisher({
        fetcher: options.fetcher ?? createNetworkControlledFetcher(),
        now: options.now,
    })
    const now = options.now ?? Date.now

    return {
        async collect(
            input: CollectDailydevAnalyticsRequest
        ): Promise<DailydevAnalyticsCollectionResponse | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const channelId = requireNonBlank(input.channelId, 'channelId')
            const publicationId = requireNonBlank(input.publicationId, 'publicationId')
            const knownContent = await options.providerAnalytics.listKnownProviderContent({
                projectId,
                subjectId,
                provider: DAILYDEV_PROVIDER,
                channelId,
                publicationIds: [publicationId],
                limit: 1,
            })
            if (knownContent === null || knownContent.length !== 1) return null

            const content = knownContent[0]
            if (content === undefined) return null

            const connections = await options.publisher.publisherStore.listPublisherConnections(
                projectId,
                subjectId
            )
            if (connections === null) return null

            const connection = connections.find(
                candidate =>
                    candidate.channelId === channelId &&
                    candidate.kind === DAILYDEV_PROVIDER &&
                    candidate.providerId === DAILYDEV_PROVIDER
            )
            const fetchedAt = requireTimestamp(now(), 'analytics fetchedAt')
            let values: Readonly<Record<(typeof dailydevPostMetricNames)[number], number>> | null =
                null
            let availability: ProviderAnalyticsAvailability = 'measured'

            if (connection === undefined) {
                availability = 'not_configured'
            } else if (connection.state !== 'active') {
                availability = 'not_authorized'
            } else {
                const secrets =
                    await options.publisher.credentialStore.resolvePublisherCredentialSecrets(
                        projectId,
                        connection.credentialId
                    )
                if (secrets === null) {
                    availability = 'not_authorized'
                } else {
                    const result = await dailydev.getPostAnalytics({
                        apiKey: secrets.accessToken,
                        postId: content.providerSubjectId,
                    })
                    if (result.kind === 'success') {
                        values = {
                            impressions: result.value.impressions,
                            reach: result.value.reach,
                            clicks: result.value.clicks,
                            upvotes: result.value.upvotes,
                            comments: result.value.comments,
                            bookmarks: result.value.bookmarks,
                            shares: result.value.shares,
                        }
                    } else if (result.kind === 'not_ready') {
                        // 404 means daily.dev has no numbers yet — never record zeros.
                        availability = 'not_found'
                    } else {
                        availability = availabilityForFailure(result.outcome)
                    }
                }
            }

            const observations: ProviderAnalyticsObservationInput[] = dailydevPostMetricNames.map(
                metricName => ({
                    projectId,
                    provider: DAILYDEV_PROVIDER,
                    subjectType: 'content',
                    providerSubjectId: content.providerSubjectId,
                    providerSubjectLabel: null,
                    providerContentRevisionId: null,
                    postdotEntityType: 'publication',
                    postdotEntityId: content.postdotEntityId,
                    metricName,
                    value: values?.[metricName] ?? null,
                    unit: 'count',
                    aggregation: 'cumulative_snapshot',
                    reportingPeriodStart: null,
                    reportingPeriodEnd: null,
                    observedAt: null,
                    fetchedAt,
                    availability: values === null ? availability : 'measured',
                    freshness: 'unknown',
                    provenance: 'dailydev.api.posts.analytics',
                })
            )
            const recorded = await options.providerAnalytics.recordObservations({
                projectId,
                subjectId,
                observations,
            })
            if (recorded === null) return null

            return {
                contractVersion: providerAnalyticsContractVersion,
                projectId,
                provider: DAILYDEV_PROVIDER,
                fetchedAt,
                inserted: recorded.inserted,
                duplicates: recorded.duplicates,
                observations: recorded.observations,
            }
        },
    }
}

export type DailydevAnalyticsService = ReturnType<typeof createDailydevAnalyticsService>
