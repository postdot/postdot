import {
    providerAnalyticsContractVersion,
    requireNonBlank,
    requireTimestamp,
    type ProviderAnalyticsAvailability,
    type ProviderAnalyticsObservation,
    type ProviderAnalyticsObservationInput,
} from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { AccessStore, ProviderAnalyticsStore } from '@postdot/db'
import {
    createMastodonAnalyticsReader,
    mastodonAccountMetricNames,
    normalizeMastodonInstanceOrigin,
    resolveMastodonStatusReference,
    type MastodonAnalyticsReader,
} from '@postdot/mastodon'

import type { ManualStore } from '../../modules/projects/types'
import type { PublisherRuntime } from '../../modules/publishers/runtime'

const metricNames = ['favourites_count', 'reblogs_count', 'replies_count'] as const

export interface MastodonAnalyticsCollectionResponse {
    readonly contractVersion: typeof providerAnalyticsContractVersion
    readonly projectId: string
    readonly provider: 'mastodon'
    readonly fetchedAt: number
    readonly inserted: number
    readonly duplicates: number
    readonly observations: readonly ProviderAnalyticsObservation[]
}

export function createMastodonAnalyticsService(options: {
    readonly providerAnalytics: ProviderAnalyticsStore
    readonly manual: Pick<ManualStore, 'getPublicationEditorState' | 'listChannels'>
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly publisher?: PublisherRuntime
    readonly reader?: MastodonAnalyticsReader
    readonly now?: () => number
}) {
    const reader =
        options.reader ??
        createMastodonAnalyticsReader({ fetcher: createNetworkControlledFetcher() })
    const now = options.now ?? Date.now
    async function identity(
        projectId: string,
        publicationId: string,
        subjectId: string,
        channelId: string
    ) {
        const editor = await options.manual.getPublicationEditorState(
            projectId,
            publicationId,
            subjectId
        )
        if (
            !editor ||
            editor.publication.state !== 'published' ||
            editor.publication.channelId !== channelId ||
            editor.publication.externalId === null
        )
            return null
        const execution = editor.profile.profile.execution
        if (execution.kind !== 'built_in' || execution.contractId !== 'mastodon') return null
        return {
            externalId: editor.publication.externalId,
            externalUrl: editor.publication.externalUrl,
        }
    }
    async function collectAccount(input: {
        readonly projectId: string
        readonly subjectId: string
        readonly channelId: string
    }): Promise<MastodonAnalyticsCollectionResponse | null> {
        const channels = await options.manual.listChannels(input.projectId, input.subjectId)
        const channel = channels?.find(candidate => candidate.id === input.channelId)
        if (
            !channel ||
            channel.execution.kind !== 'built_in' ||
            channel.execution.contractId !== 'mastodon'
        ) {
            return null
        }

        let availability: ProviderAnalyticsAvailability = 'not_configured'
        let accountId = input.channelId
        let accountLabel: string | null = null
        let metrics:
            | Extract<
                  Awaited<ReturnType<MastodonAnalyticsReader['getAccountMetrics']>>,
                  { kind: 'available' }
              >['metrics']
            | null = null

        const connections = options.publisher
            ? await options.publisher.publisherStore.listPublisherConnections(
                  input.projectId,
                  input.subjectId
              )
            : null
        const connection = connections?.find(
            candidate =>
                candidate.channelId === input.channelId &&
                candidate.kind === 'mastodon' &&
                candidate.providerId === 'mastodon'
        )

        if (connection !== undefined && options.publisher) {
            accountId = connection.destination?.id ?? connection.externalAccountId
            accountLabel = connection.destination?.name ?? connection.externalAccountName ?? null
            if (connection.state !== 'active' || !connection.scopes.includes('read:accounts')) {
                availability = 'not_authorized'
            } else {
                const secrets =
                    await options.publisher.credentialStore.resolvePublisherCredentialSecrets(
                        input.projectId,
                        connection.credentialId
                    )
                const origin = resolveConnectionOrigin(connection.endpointUrl)
                if (secrets === null) {
                    availability = 'not_authorized'
                } else if (origin === null) {
                    availability = 'not_configured'
                } else {
                    try {
                        const result = await reader.getAccountMetrics({
                            baseUrl: origin,
                            accessToken: secrets.accessToken,
                            expectedAccountId: connection.externalAccountId,
                        })
                        if (result.kind === 'available') {
                            metrics = result.metrics
                            accountId = result.accountId
                            accountLabel = result.acct ?? accountLabel
                        } else {
                            availability = result.availability
                        }
                    } catch {
                        availability = 'temporarily_unavailable'
                    }
                }
            }
        }

        if (!(await options.access.canAccessProject(input.projectId, input.subjectId, 'editor'))) {
            return null
        }

        const fetchedAt = requireTimestamp(now(), 'analytics fetchedAt')
        const observations: ProviderAnalyticsObservationInput[] = mastodonAccountMetricNames.map(
            metricName => ({
                projectId: input.projectId,
                provider: 'mastodon',
                subjectType: 'account',
                providerSubjectId: accountId,
                providerSubjectLabel: accountLabel,
                providerContentRevisionId: null,
                postdotEntityType: 'channel',
                postdotEntityId: input.channelId,
                metricName,
                value: metrics?.[metricName].value ?? null,
                unit: 'count',
                aggregation: 'cumulative_snapshot',
                reportingPeriodStart: null,
                reportingPeriodEnd: null,
                observedAt: null,
                fetchedAt,
                availability: metrics?.[metricName].availability ?? availability,
                freshness: 'unknown',
                provenance: 'mastodon.api.account.counts',
            })
        )
        const recorded = await options.providerAnalytics.recordObservations({
            projectId: input.projectId,
            subjectId: input.subjectId,
            observations,
        })
        if (!recorded) return null
        return {
            contractVersion: providerAnalyticsContractVersion,
            projectId: input.projectId,
            provider: 'mastodon',
            fetchedAt,
            inserted: recorded.inserted,
            duplicates: recorded.duplicates,
            observations: recorded.observations,
        }
    }

    return {
        async collect(input: {
            readonly projectId: string
            readonly subjectId: string
            readonly channelId: string
            readonly publicationId?: string
        }): Promise<MastodonAnalyticsCollectionResponse | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const channelId = requireNonBlank(input.channelId, 'channelId')
            if (!(await options.access.canAccessProject(projectId, subjectId, 'editor')))
                return null
            if (input.publicationId === undefined) {
                return collectAccount({ projectId, subjectId, channelId })
            }
            const publicationId = requireNonBlank(input.publicationId, 'publicationId')
            const initial = await identity(projectId, publicationId, subjectId, channelId)
            if (!initial) return null
            const reference = resolveMastodonStatusReference(
                initial.externalId,
                initial.externalUrl
            )
            let availability: ProviderAnalyticsAvailability = 'not_supported'
            let metrics:
                | Extract<
                      Awaited<ReturnType<MastodonAnalyticsReader['getStatusMetrics']>>,
                      { kind: 'available' }
                  >['metrics']
                | null = null
            if (reference) {
                try {
                    const result = await reader.getStatusMetrics(reference)
                    if (result.requestedUri !== reference.rootUri) availability = 'invalid_response'
                    else if (result.kind === 'available') metrics = result.metrics
                    else availability = result.availability
                } catch {
                    availability = 'temporarily_unavailable'
                }
            }
            // Provider reads are asynchronous; lost editor access or a changed
            // retained receipt must not be recorded under the original identity.
            if (!(await options.access.canAccessProject(projectId, subjectId, 'editor')))
                return null
            const current = await identity(projectId, publicationId, subjectId, channelId)
            if (
                !current ||
                current.externalId !== initial.externalId ||
                current.externalUrl !== initial.externalUrl
            )
                return null
            const fetchedAt = requireTimestamp(now(), 'analytics fetchedAt')
            const observations: ProviderAnalyticsObservationInput[] = metricNames.map(
                metricName => ({
                    projectId,
                    provider: 'mastodon',
                    subjectType: 'content',
                    providerSubjectId:
                        reference?.rootUri ?? initial.externalUrl ?? initial.externalId,
                    providerSubjectLabel: null,
                    providerContentRevisionId: null,
                    postdotEntityType: 'publication',
                    postdotEntityId: publicationId,
                    metricName,
                    value: metrics?.[metricName].value ?? null,
                    unit: 'count',
                    aggregation: 'cumulative_snapshot',
                    reportingPeriodStart: null,
                    reportingPeriodEnd: null,
                    observedAt: null,
                    fetchedAt,
                    availability: metrics?.[metricName].availability ?? availability,
                    freshness: 'unknown',
                    provenance: 'mastodon.api.status.counts',
                })
            )
            const recorded = await options.providerAnalytics.recordObservations({
                projectId,
                subjectId,
                observations,
            })
            if (!recorded) return null
            return {
                contractVersion: providerAnalyticsContractVersion,
                projectId,
                provider: 'mastodon',
                fetchedAt,
                inserted: recorded.inserted,
                duplicates: recorded.duplicates,
                observations: recorded.observations,
            }
        },
    }
}

export type MastodonAnalyticsService = ReturnType<typeof createMastodonAnalyticsService>

function resolveConnectionOrigin(endpointUrl: string | null): string | null {
    if (!endpointUrl) return null
    try {
        return normalizeMastodonInstanceOrigin(new URL(endpointUrl).origin)
    } catch {
        return null
    }
}
