import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const xApi = {
    async listXProviderAnalytics(
        projectId: string,
        options: WebApiRequests['listXProviderAnalytics'] = {}
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.x.get({ query: options })
        )
    },
    async listLatestXProviderAnalytics(projectId: string, publicationIds: readonly string[]) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.x.latest.get({
                query: { publicationIds: [...publicationIds] },
            })
        )
    },
    async collectXProviderAnalytics(projectId: string, channelId: string, publicationId?: string) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.x.collect.post({
                channelId,
                ...(publicationId === undefined ? {} : { publicationId }),
            })
        )
    },
    /**
     * Start the direct X professional account authorization. The
     * provider redirects to X, so the caller sends the browser to the
     * returned URL and the shared callback completes the connection.
     */
    async startXPublisherConnection(
        projectId: string,
        channelId: string,
        providerApplicationId?: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.x.connect.post(
                    providerApplicationId === undefined ? {} : { providerApplicationId }
                )
        )
    },
}
