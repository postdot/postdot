import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'

export const dailydevApi = {
    async listDailydevProviderAnalytics(
        projectId: string,
        options: WebApiRequests['listDailydevProviderAnalytics'] = {}
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.dailydev.get({
                query: options,
            })
        )
    },
    async listLatestDailydevProviderAnalytics(
        projectId: string,
        publicationIds: readonly string[]
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.dailydev.latest.get({
                query: { publicationIds: [...publicationIds] },
            })
        )
    },
    async collectDailydevProviderAnalytics(
        projectId: string,
        channelId: string,
        publicationId: string
    ) {
        return unwrap(
            await client.api.projects({ projectId }).analytics.provider.dailydev.collect.post({
                channelId,
                publicationId,
            })
        )
    },
    async listDailydevSquads(projectId: string, channelId: string, apiKey: string) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.dailydev.squads.post({ apiKey })
        )
    },
    async connectDailydevPublisher(
        projectId: string,
        channelId: string,
        input: { readonly apiKey: string; readonly squadId?: string }
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.dailydev.connect.post(input)
        )
    },
}
