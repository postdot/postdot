import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const redditApi = {
    async connectRedditPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectRedditPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.reddit.connect.post(input)
        )
    },
}
