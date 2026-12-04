import {
    type ProviderAnalyticsAvailability,
    type ProviderAnalyticsObservationInput,
} from '@postdot/core'
import { verifyPublishedDestination, type PublisherConnection } from '@postdot/db'

import type { ProjectModuleOptions } from '../modules/projects'
import type { PublisherRuntime } from '../modules/publishers/runtime'

export type AnalyticsMetrics = Readonly<Record<string, unknown>>
export type ConnectedAnalyticsRead = AnalyticsMetrics | ProviderAnalyticsAvailability

export function analyticsHttpFailure(status: number): ProviderAnalyticsAvailability {
    if (status === 401 || status === 403) return 'not_authorized'
    if (status === 404) return 'not_found'
    if (status === 429) return 'rate_limited'
    if (status === 402) return 'not_configured'
    return 'temporarily_unavailable'
}

export type CollectConnectedAnalytics = ReturnType<typeof createConnectedAnalytics>['collect']

export function createConnectedAnalytics<const Id extends string>(
    options: ProjectModuleOptions,
    policy: {
        id: Id
        metrics: (target: { publication: boolean; organization: boolean }) => readonly string[]
        reportingPeriod?: (metric: string, at: number) => { start: number; end: number } | undefined
        read: (input: {
            publisher: PublisherRuntime
            connection: PublisherConnection
            projectId: string
            postId: string | undefined
            at: number
            publishedAt: number | null
        }) => Promise<ConnectedAnalyticsRead>
    }
) {
    return {
        async collect(input: {
            projectId: string
            subjectId: string
            channelId: string
            publicationId?: string
        }) {
            const { projectId, subjectId, channelId, publicationId } = input
            if (!(await options.access.canAccessProject(projectId, subjectId, 'editor')))
                return null
            const channels = await options.manualStore.listChannels(projectId, subjectId)
            const channel = channels?.find(item => item.id === channelId)
            if (
                channel?.execution.kind !== 'built_in' ||
                channel.execution.contractId !== policy.id ||
                // A channel published by hand has no account to read with (ADR-109).
                channel.executionMode === 'manual'
            )
                return null
            const editor =
                publicationId === undefined
                    ? undefined
                    : await options.manualStore.getPublicationEditorState(
                          projectId,
                          publicationId,
                          subjectId
                      )
            const connection = await options.publisher.publisherStore.getPublisherConnection(
                projectId,
                channelId,
                subjectId
            )
            const content =
                publicationId === undefined
                    ? undefined
                    : (
                          await options.providerAnalytics.listKnownProviderContent({
                              projectId,
                              subjectId,
                              channelId,
                              provider: policy.id,
                              publicationIds: [publicationId],
                              limit: 1,
                          })
                      )?.[0]
            if (publicationId !== undefined && !content) return null
            const at = (options.now ?? Date.now)()
            const organization = connection?.destination?.type === 'organization'
            let metrics: ConnectedAnalyticsRead = connection ? 'not_authorized' : 'not_configured'
            if (connection?.state === 'active' && connection.providerId === policy.id) {
                const verified =
                    !publicationId ||
                    (options.database &&
                        (
                            await verifyPublishedDestination(
                                options.database,
                                projectId,
                                publicationId,
                                channelId
                            )
                        ).ok)
                if (verified) {
                    try {
                        metrics = await policy.read({
                            publisher: options.publisher,
                            connection,
                            projectId,
                            postId: content?.providerSubjectId,
                            at,
                            publishedAt: editor?.publication.publishedAt ?? null,
                        })
                    } catch {
                        metrics = 'temporarily_unavailable'
                    }
                }
            }
            if (!(await options.access.canAccessProject(projectId, subjectId, 'editor')))
                return null
            const observations: ProviderAnalyticsObservationInput[] = policy
                .metrics({ publication: content !== undefined, organization })
                .map(metricName => {
                    const candidate = typeof metrics === 'string' ? null : metrics[metricName]
                    const value =
                        typeof candidate === 'number' &&
                        Number.isFinite(candidate) &&
                        candidate >= 0
                            ? candidate
                            : null
                    const period = policy.reportingPeriod?.(metricName, at)
                    return {
                        projectId,
                        provider: policy.id,
                        subjectType: content ? 'content' : 'account',
                        providerSubjectId:
                            content?.providerSubjectId ??
                            connection?.destination?.id ??
                            connection?.externalAccountId ??
                            channelId,
                        providerSubjectLabel: content
                            ? null
                            : (connection?.destination?.name ??
                              connection?.externalAccountName ??
                              null),
                        providerContentRevisionId: null,
                        postdotEntityType: content ? 'publication' : 'channel',
                        postdotEntityId: content?.postdotEntityId ?? channelId,
                        metricName,
                        value,
                        unit: 'count',
                        aggregation: period
                            ? 'daily_total'
                            : content
                              ? 'cumulative_snapshot'
                              : 'daily_snapshot',
                        reportingPeriodStart: period?.start ?? null,
                        reportingPeriodEnd: period?.end ?? null,
                        observedAt: period?.end ?? null,
                        fetchedAt: at,
                        availability:
                            typeof metrics === 'string'
                                ? metrics
                                : value === null
                                  ? 'not_reported'
                                  : 'measured',
                        freshness: 'unknown',
                        provenance: `${policy.id}_api`,
                    }
                })
            const recorded = await options.providerAnalytics.recordObservations({
                projectId,
                subjectId,
                observations,
            })
            return recorded && { provider: policy.id, projectId, fetchedAt: at, ...recorded }
        },
    }
}
