import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const facebookApi = {
    async listFacebookProviderAnalytics(
        projectId: string,
        options: WebApiRequests['listFacebookProviderAnalytics'] = {}
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .analytics.provider.facebook.get({ query: options })
        )
    },
    async listLatestFacebookProviderAnalytics(
        projectId: string,
        publicationIds: readonly string[]
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.facebook.latest.get({
                query: { publicationIds: [...publicationIds] },
            })
        )
    },
    async collectFacebookProviderAnalytics(
        projectId: string,
        channelId: string,
        publicationId?: string
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.facebook.collect.post({
                channelId,
                ...(publicationId === undefined ? {} : { publicationId }),
            })
        )
    },
    async startFacebookPublisherConnection(
        projectId: string,
        channelId: string,
        providerApplicationId?: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.facebook.connect.post({ providerApplicationId })
        )
    },
    async listFacebookPages(
        projectId: string,
        channelId: string,
        selection: string,
        after?: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.facebook.pages.get({ query: { selection, after } })
        )
    },
    async selectFacebookPage(
        projectId: string,
        channelId: string,
        input: WebApiRequests['selectFacebookPage']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.facebook.select.post(input)
        )
    },
}
