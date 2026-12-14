import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const threadsApi = {
    async connectThreadsPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectThreadsPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.threads.connect.post(input)
        )
    },
}
