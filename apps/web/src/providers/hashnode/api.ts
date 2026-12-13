import { client, unwrap } from '@/lib/api-transport'

export const hashnodeApi = {
    async connectHashnodePublisher(
        projectId: string,
        channelId: string,
        publicationHost: string,
        accessToken: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.hashnode.connect.post({ publicationHost, accessToken })
        )
    },
}
