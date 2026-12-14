import { client, unwrap } from '@/lib/api-transport'

export const pixelfedApi = {
    async connectPixelfedPublisher(
        projectId: string,
        channelId: string,
        instanceUrl: string,
        accessToken: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.pixelfed.connect.post({ instanceUrl, accessToken })
        )
    },
}
