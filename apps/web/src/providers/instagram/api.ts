import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const instagramApi = {
    async listInstagramProviderAnalytics(
        projectId: string,
        options: WebApiRequests['listInstagramProviderAnalytics'] = {}
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .analytics.provider.instagram.get({ query: options })
        )
    },
    async listLatestInstagramProviderAnalytics(
        projectId: string,
        publicationIds: readonly string[]
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.instagram.latest.get({
                query: { publicationIds: [...publicationIds] },
            })
        )
    },
    async collectInstagramProviderAnalytics(
        projectId: string,
        channelId: string,
        publicationId?: string
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.instagram.collect.post({
                channelId,
                ...(publicationId === undefined ? {} : { publicationId }),
            })
        )
    },
    /**
     * Start the direct Instagram professional account authorization. The
     * provider redirects to Instagram, so the caller sends the browser to the
     * returned URL and the shared callback completes the connection.
     */
    async startInstagramConnection(
        projectId: string,
        channelId: string,
        providerApplicationId?: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.instagram.connect.post(
                    providerApplicationId === undefined ? {} : { providerApplicationId }
                )
        )
    },
}
