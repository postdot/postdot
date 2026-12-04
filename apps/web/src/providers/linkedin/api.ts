import type { WebApiRequests } from '@postdot/client'
import type { LinkedInConnectionDestination } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const linkedinApi = {
    async listLinkedInProviderAnalytics(
        projectId: string,
        options: WebApiRequests['listLinkedInProviderAnalytics'] = {}
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .analytics.provider.linkedin.get({ query: options })
        )
    },
    async listLatestLinkedInProviderAnalytics(
        projectId: string,
        publicationIds: readonly string[]
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.linkedin.latest.get({
                query: { publicationIds: [...publicationIds] },
            })
        )
    },
    async collectLinkedInProviderAnalytics(
        projectId: string,
        channelId: string,
        publicationId?: string
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.linkedin.collect.post({
                channelId,
                ...(publicationId === undefined ? {} : { publicationId }),
            })
        )
    },
    /**
     * Start the direct LinkedIn professional account authorization. The
     * provider redirects to LinkedIn, so the caller sends the browser to the
     * returned URL and the shared callback completes the connection.
     */
    async startLinkedInPublisherConnection(
        projectId: string,
        channelId: string,
        destination?: LinkedInConnectionDestination,
        providerApplicationId?: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.linkedin.connect.post({
                    ...(destination === undefined ? {} : { destination }),
                    ...(providerApplicationId === undefined ? {} : { providerApplicationId }),
                })
        )
    },
}
