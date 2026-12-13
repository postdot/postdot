import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const discourseApi = {
    async connectDiscoursePublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectDiscoursePublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.discourse.connect.post(input)
        )
    },
}
