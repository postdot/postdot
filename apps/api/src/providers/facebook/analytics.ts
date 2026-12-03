import {
    providerAnalyticsContractVersion,
    requireNonBlank,
    requireTimestamp,
    type ProviderAnalyticsAvailability,
    type ProviderAnalyticsObservation,
    type ProviderAnalyticsObservationInput,
} from '@postdot/core'
import type { AccessStore, ProviderAnalyticsStore } from '@postdot/db'
import {
    createFacebookAnalyticsReader,
    FACEBOOK_ANALYTICS_PAGE_PROVENANCE,
    FACEBOOK_ANALYTICS_POST_PROVENANCE,
    facebookPageMetricNames,
    facebookPostMetricNames,
    hasFacebookInsightsPermission,
    type FacebookAnalyticsReader,
    type FacebookFetcher,
} from '@postdot/facebook'

import type { ManualStore } from '../../modules/projects/types'
import type { PublisherRuntime } from '../../modules/publishers/runtime'

export interface FacebookAnalyticsCollectionResponse {
    readonly contractVersion: typeof providerAnalyticsContractVersion
    readonly projectId: string
    readonly provider: 'facebook'
    readonly fetchedAt: number
    readonly inserted: number
    readonly duplicates: number
    readonly observations: readonly ProviderAnalyticsObservation[]
}

export interface FacebookAnalyticsServiceOptions {
    readonly providerAnalytics: ProviderAnalyticsStore
    readonly publisher: PublisherRuntime
    readonly manual: Pick<ManualStore, 'listChannels'>
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly reader?: FacebookAnalyticsReader
    readonly fetcher?: FacebookFetcher
    readonly now?: () => number
}

export interface CollectFacebookAnalyticsRequest {
    readonly projectId: string
    readonly subjectId: string
    readonly channelId: string
    readonly publicationId?: string
}

export function createFacebookAnalyticsService(options: FacebookAnalyticsServiceOptions) {
    const reader =
        options.reader ??
        createFacebookAnalyticsReader(
            options.fetcher === undefined ? {} : { fetcher: options.fetcher }
        )
    const now = options.now ?? Date.now

    return {
        async collect(
            input: CollectFacebookAnalyticsRequest
        ): Promise<FacebookAnalyticsCollectionResponse | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const channelId = requireNonBlank(input.channelId, 'channelId')
            if (!(await options.access.canAccessProject(projectId, subjectId, 'editor'))) {
                return null
            }

            const channels = await options.manual.listChannels(projectId, subjectId)
            const channel = channels?.find(candidate => candidate.id === channelId)
            if (
                !channel ||
                channel.execution.kind !== 'built_in' ||
                channel.execution.contractId !== 'facebook'
            ) {
                return null
            }

            const connections = await options.publisher.publisherStore.listPublisherConnections(
                projectId,
                subjectId
            )
            if (connections === null) return null
            const connection = connections.find(
                candidate =>
                    candidate.channelId === channelId &&
                    candidate.kind === 'facebook' &&
                    candidate.providerId === 'facebook'
            )

            const publicationId =
                input.publicationId === undefined
                    ? undefined
                    : requireNonBlank(input.publicationId, 'publicationId')

            if (publicationId !== undefined) {
                const knownContent = await options.providerAnalytics.listKnownProviderContent({
                    projectId,
                    subjectId,
                    provider: 'facebook',
                    channelId,
                    publicationIds: [publicationId],
                    limit: 1,
                })
                if (knownContent === null || knownContent.length !== 1) return null
                const content = knownContent[0]!

                let availability: ProviderAnalyticsAvailability = 'not_configured'
                let metrics:
                    | Extract<
                          Awaited<ReturnType<FacebookAnalyticsReader['getPostInsights']>>,
                          { kind: 'available' }
                      >['metrics']
                    | null = null

                if (connection !== undefined) {
                    if (
                        connection.state !== 'active' ||
                        !hasFacebookInsightsPermission(connection.scopes)
                    ) {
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
                            const pageId =
                                connection.destination?.id ?? connection.externalAccountId
                            const result = await reader.getPostInsights({
                                pageToken: secrets.accessToken,
                                pageId,
                                postId: content.providerSubjectId,
                            })
                            if (result.kind === 'available') metrics = result.metrics
                            else availability = result.availability
                        }
                    }
                }

                if (!(await options.access.canAccessProject(projectId, subjectId, 'editor'))) {
                    return null
                }

                const fetchedAt = requireTimestamp(now(), 'analytics fetchedAt')
                const observations: ProviderAnalyticsObservationInput[] =
                    facebookPostMetricNames.map(metricName => ({
                        projectId,
                        provider: 'facebook',
                        subjectType: 'content',
                        providerSubjectId: content.providerSubjectId,
                        providerSubjectLabel: null,
                        providerContentRevisionId: null,
                        postdotEntityType: 'publication',
                        postdotEntityId: content.postdotEntityId,
                        metricName,
                        value: metrics?.[metricName].value ?? null,
                        unit: 'count',
                        aggregation: 'cumulative_snapshot',
                        reportingPeriodStart: null,
                        reportingPeriodEnd: null,
                        observedAt: metrics?.[metricName].observedAt ?? null,
                        fetchedAt,
                        availability: metrics?.[metricName].availability ?? availability,
                        freshness: 'unknown',
                        provenance: FACEBOOK_ANALYTICS_POST_PROVENANCE,
                    }))

                const recorded = await options.providerAnalytics.recordObservations({
                    projectId,
                    subjectId,
                    observations,
                })
                if (recorded === null) return null

                return {
                    contractVersion: providerAnalyticsContractVersion,
                    projectId,
                    provider: 'facebook',
                    fetchedAt,
                    inserted: recorded.inserted,
                    duplicates: recorded.duplicates,
                    observations: recorded.observations,
                }
            }

            // Account (Page) insights
            let availability: ProviderAnalyticsAvailability = 'not_configured'
            let metrics:
                | Extract<
                      Awaited<ReturnType<FacebookAnalyticsReader['getPageInsights']>>,
                      { kind: 'available' }
                  >['metrics']
                | null = null
            const pageId = connection?.destination?.id ?? connection?.externalAccountId ?? channelId
            const pageLabel =
                connection?.destination?.name ?? connection?.externalAccountName ?? null

            if (connection !== undefined) {
                if (
                    connection.state !== 'active' ||
                    !hasFacebookInsightsPermission(connection.scopes)
                ) {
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
                        const result = await reader.getPageInsights({
                            pageToken: secrets.accessToken,
                            pageId,
                        })
                        if (result.kind === 'available') metrics = result.metrics
                        else availability = result.availability
                    }
                }
            }

            if (!(await options.access.canAccessProject(projectId, subjectId, 'editor'))) {
                return null
            }

            const fetchedAt = requireTimestamp(now(), 'analytics fetchedAt')
            const observations: ProviderAnalyticsObservationInput[] = facebookPageMetricNames.map(
                metricName => ({
                    projectId,
                    provider: 'facebook',
                    subjectType: 'account',
                    providerSubjectId: pageId,
                    providerSubjectLabel: pageLabel,
                    providerContentRevisionId: null,
                    postdotEntityType: 'channel',
                    postdotEntityId: channelId,
                    metricName,
                    value: metrics?.[metricName].value ?? null,
                    unit: 'count',
                    aggregation: 'daily_snapshot',
                    reportingPeriodStart: null,
                    reportingPeriodEnd: null,
                    observedAt: metrics?.[metricName].observedAt ?? null,
                    fetchedAt,
                    availability: metrics?.[metricName].availability ?? availability,
                    freshness: 'unknown',
                    provenance: FACEBOOK_ANALYTICS_PAGE_PROVENANCE,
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
                provider: 'facebook',
                fetchedAt,
                inserted: recorded.inserted,
                duplicates: recorded.duplicates,
                observations: recorded.observations,
            }
        },
    }
}

export type FacebookAnalyticsService = ReturnType<typeof createFacebookAnalyticsService>
