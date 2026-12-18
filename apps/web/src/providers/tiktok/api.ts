import { client, unwrap } from '@/lib/api-transport'

export interface TikTokConnectInput {
    readonly accessToken: string
    readonly refreshToken?: string
    readonly clientKey?: string
    readonly clientSecret?: string
}

export const tiktokApi = {
    async connectTikTokPublisher(projectId: string, channelId: string, input: TikTokConnectInput) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.tiktok.connect.post(input)
        )
    },
}
