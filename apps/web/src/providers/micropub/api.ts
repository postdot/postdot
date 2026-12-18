import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const micropubApi = {
    async connectMicropubPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectMicropubPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.micropub.connect.post(input)
        )
    },
}
