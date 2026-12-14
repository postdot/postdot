import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const lemmyApi = {
    async connectLemmyPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectLemmyPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.lemmy.connect.post(input)
        )
    },
}
