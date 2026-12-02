import { client, unwrap } from '@/lib/api-transport'

export const youtubeApi = {
    async startYouTubeConnection(
        projectId: string,
        channelId: string,
        providerApplicationId?: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.youtube.connect.post(
                    providerApplicationId ? { providerApplicationId } : {}
                )
        )
    },
}
