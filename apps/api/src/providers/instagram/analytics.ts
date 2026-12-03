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
    createInstagramAnalyticsReader,
    hasInstagramInsightsPermission,
    INSTAGRAM_ANALYTICS_ACCOUNT_PROVENANCE,
    INSTAGRAM_ANALYTICS_MEDIA_PROVENANCE,
    INSTAGRAM_GRAPH_ORIGIN,
    instagramAccountMetricNames,
    instagramFacebookGraphOrigin,
    instagramMediaMetricNames,
    type InstagramAnalyticsReader,
    type InstagramFetcher,
} from '@postdot/instagram'

import type { ManualStore } from '../../modules/projects/types'
import type { PublisherRuntime } from '../../modules/publishers/runtime'

export interface InstagramAnalyticsCollectionResponse {
    readonly contractVersion: typeof providerAnalyticsContractVersion
    readonly projectId: string
    readonly provider: 'instagram'
    readonly fetchedAt: number
    readonly inserted: number
    readonly duplicates: number
    readonly observations: readonly ProviderAnalyticsObservation[]
}

export interface InstagramAnalyticsServiceOptions {
    readonly providerAnalytics: ProviderAnalyticsStore
    readonly publisher: PublisherRuntime
    readonly manual: Pick<ManualStore, 'listChannels'>
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly reader?: InstagramAnalyticsReader
    readonly fetcher?: InstagramFetcher
    readonly now?: () => number
}

export interface CollectInstagramAnalyticsRequest {
    readonly projectId: string
    readonly subjectId: string
    readonly channelId: string
    readonly publicationId?: string
}

function resolveGraphOrigin(providerSession: string | null): string {
    if (!providerSession) return INSTAGRAM_GRAPH_ORIGIN
    try {
        const parsed = JSON.parse(providerSession) as { readonly graphOrigin?: unknown } | null
        if (parsed?.graphOrigin === instagramFacebookGraphOrigin) {
            return instagramFacebookGraphOrigin
        }
    } catch {
        // Default to Direct Instagram Login Graph host.
    }
    return INSTAGRAM_GRAPH_ORIGIN
}

export function createInstagramAnalyticsService(options: InstagramAnalyticsServiceOptions) {
    const reader =
        options.reader ??
        createInstagramAnalyticsReader(
            options.fetcher === undefined ? {} : { fetcher: options.fetcher }
        )
    const now = options.now ?? Date.now

    return {
        async collect(
            input: CollectInstagramAnalyticsRequest
        ): Promise<InstagramAnalyticsCollectionResponse | null> {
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
                channel.execution.contractId !== 'instagram'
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
                    candidate.kind === 'instagram' &&
                    candidate.providerId === 'instagram'
            )

            const publicationId =
                input.publicationId === undefined
                    ? undefined
                    : requireNonBlank(input.publicationId, 'publicationId')

            if (publicationId !== undefined) {
                const knownContent = await options.providerAnalytics.listKnownProviderContent({
                    projectId,
                    subjectId,
                    provider: 'instagram',
                    channelId,
                    publicationIds: [publicationId],
                    limit: 1,
                })
                if (knownContent === null || knownContent.length !== 1) return null
                const content = knownContent[0]!

                let availability: ProviderAnalyticsAvailability = 'not_configured'
                let metrics:
                    | Extract<
                          Awaited<ReturnType<InstagramAnalyticsReader['getMediaInsights']>>,
                          { kind: 'available' }
                      >['metrics']
                    | null = null

                if (connection !== undefined) {
                    if (connection.state !== 'active') {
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
                            const graphOrigin = resolveGraphOrigin(secrets.providerSession)
                            if (!hasInstagramInsightsPermission(connection.scopes, graphOrigin)) {
                                availability = 'not_authorized'
                            } else {
                                const result = await reader.getMediaInsights({
                                    accessToken: secrets.accessToken,
                                    mediaId: content.providerSubjectId,
                                    graphOrigin,
                                })
                                if (result.kind === 'available') metrics = result.metrics
                                else availability = result.availability
                            }
                        }
                    }
                }

                if (!(await options.access.canAccessProject(projectId, subjectId, 'editor'))) {
                    return null
                }

                const fetchedAt = requireTimestamp(now(), 'analytics fetchedAt')
                const observations: ProviderAnalyticsObservationInput[] =
                    instagramMediaMetricNames.map(metricName => ({
                        projectId,
                        provider: 'instagram',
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
                        provenance: INSTAGRAM_ANALYTICS_MEDIA_PROVENANCE,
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
                    provider: 'instagram',
                    fetchedAt,
                    inserted: recorded.inserted,
                    duplicates: recorded.duplicates,
                    observations: recorded.observations,
                }
            }

            // Account insights
            let availability: ProviderAnalyticsAvailability = 'not_configured'
            let metrics:
                | Extract<
                      Awaited<ReturnType<InstagramAnalyticsReader['getAccountInsights']>>,
                      { kind: 'available' }
                  >['metrics']
                | null = null
            const accountId =
                connection?.destination?.id ?? connection?.externalAccountId ?? channelId
            const accountLabel =
                connection?.destination?.name ?? connection?.externalAccountName ?? null

            if (connection !== undefined) {
                if (connection.state !== 'active') {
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
                        const graphOrigin = resolveGraphOrigin(secrets.providerSession)
                        if (!hasInstagramInsightsPermission(connection.scopes, graphOrigin)) {
                            availability = 'not_authorized'
                        } else {
                            const result = await reader.getAccountInsights({
                                accessToken: secrets.accessToken,
                                accountId,
                                graphOrigin,
                            })
                            if (result.kind === 'available') metrics = result.metrics
                            else availability = result.availability
                        }
                    }
                }
            }

            if (!(await options.access.canAccessProject(projectId, subjectId, 'editor'))) {
                return null
            }

            const fetchedAt = requireTimestamp(now(), 'analytics fetchedAt')
            const observations: ProviderAnalyticsObservationInput[] =
                instagramAccountMetricNames.map(metricName => ({
                    projectId,
                    provider: 'instagram',
                    subjectType: 'account',
                    providerSubjectId: accountId,
                    providerSubjectLabel: accountLabel,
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
                    provenance: INSTAGRAM_ANALYTICS_ACCOUNT_PROVENANCE,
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
                provider: 'instagram',
                fetchedAt,
                inserted: recorded.inserted,
                duplicates: recorded.duplicates,
                observations: recorded.observations,
            }
        },
    }
}

export type InstagramAnalyticsService = ReturnType<typeof createInstagramAnalyticsService>
