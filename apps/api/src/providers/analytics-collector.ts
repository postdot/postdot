import type { ProviderAnalyticsObservation } from '@postdot/core'

import type { AnalyticsCollectionCollector } from '../modules/analytics/collection-runtime'
import type { ProviderAnalyticsServices } from './project-routes'

/**
 * The scheduled collector over the provider analytics services.
 *
 * A channel names its provider through the publisher context, so the runtime only has to
 * pick the service and call it. Each call records observations the same way a manual Refresh
 * does, which is what keeps a scheduled read and a pressed button indistinguishable in the
 * history.
 *
 * The provider services accept one publication at a time (Bluesky accepts a list), so a batch
 * is a short loop. The runtime bounds how many calls a provider receives per tick, so the
 * loop cannot grow into a quota spike.
 */

interface Collected {
    readonly inserted: number
    readonly duplicates: number
    readonly observations: readonly ProviderAnalyticsObservation[]
}

function summarize(
    provider: string,
    fetchedAt: number,
    results: readonly (Collected | null)[]
): {
    provider: string
    fetchedAt: number
    inserted: number
    duplicates: number
    rateLimited: boolean
} | null {
    const collected = results.filter((result): result is Collected => result !== null)
    if (collected.length === 0) return null
    return {
        provider,
        fetchedAt,
        inserted: collected.reduce((sum, result) => sum + result.inserted, 0),
        duplicates: collected.reduce((sum, result) => sum + result.duplicates, 0),
        rateLimited: collected.some(result =>
            result.observations.some(observation => observation.availability === 'rate_limited')
        ),
    }
}

export function createProviderAnalyticsCollector(
    services: ProviderAnalyticsServices,
    options: { readonly now?: () => number } = {}
): AnalyticsCollectionCollector {
    const now = options.now ?? Date.now
    return {
        async collect(input) {
            const { projectId, subjectId, channelId, provider, publicationIds } = input
            const fetchedAt = now()
            if (provider === 'bluesky') {
                const result = await services.bluesky.collect({
                    projectId,
                    subjectId,
                    channelId,
                    publicationIds,
                })
                return summarize(provider, fetchedAt, [result])
            }
            const results: (Collected | null)[] = []
            for (const publicationId of publicationIds) {
                if (provider === 'dailydev') {
                    results.push(
                        await services.dailydev.collect({
                            projectId,
                            subjectId,
                            channelId,
                            publicationId,
                        })
                    )
                } else if (provider === 'devto') {
                    results.push(
                        await services.devto.collect({
                            projectId,
                            subjectId,
                            channelId,
                            publicationId,
                        })
                    )
                } else if (provider === 'facebook') {
                    results.push(
                        await services.facebook.collect({
                            projectId,
                            subjectId,
                            channelId,
                            publicationId,
                        })
                    )
                } else if (provider === 'instagram') {
                    results.push(
                        await services.instagram.collect({
                            projectId,
                            subjectId,
                            channelId,
                            publicationId,
                        })
                    )
                } else if (provider === 'mastodon') {
                    results.push(
                        await services.mastodon.collect({
                            projectId,
                            subjectId,
                            channelId,
                            publicationId,
                        })
                    )
                } else if (provider === 'x') {
                    results.push(
                        await services.x.collect({ projectId, subjectId, channelId, publicationId })
                    )
                } else if (provider === 'linkedin') {
                    results.push(
                        await services.linkedin.collect({
                            projectId,
                            subjectId,
                            channelId,
                            publicationId,
                        })
                    )
                } else {
                    // A provider without an insights reader never collected anything; the
                    // runtime sees null and moves on instead of retrying forever.
                    return null
                }
            }
            return summarize(provider, fetchedAt, results)
        },
    }
}
