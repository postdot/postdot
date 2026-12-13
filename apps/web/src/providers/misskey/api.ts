import { client, unwrap } from '@/lib/api-transport'

export const misskeyApi = {
    async connectMisskeyPublisher(
        projectId: string,
        channelId: string,
        siteUrl: string,
        accessToken: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.misskey.connect.post({ siteUrl, accessToken })
        )
    },
}
