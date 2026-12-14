import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const mediumApi = {
    async connectMediumPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectMediumPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.medium.connect.post(input)
        )
    },
}
