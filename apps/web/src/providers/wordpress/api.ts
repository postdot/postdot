import { client, unwrap } from '@/lib/api-transport'

export const wordpressApi = {
    async connectWordPressPublisher(
        projectId: string,
        channelId: string,
        siteUrl: string,
        username: string,
        applicationPassword: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.wordpress.connect.post({ siteUrl, username, applicationPassword })
        )
    },
}
