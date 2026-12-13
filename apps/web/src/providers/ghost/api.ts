import { client, unwrap } from '@/lib/api-transport'

export const ghostApi = {
    async connectGhostPublisher(
        projectId: string,
        channelId: string,
        siteUrl: string,
        adminApiKey: string
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.ghost.connect.post({ siteUrl, adminApiKey })
        )
    },
}
