import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const slackApi = {
    async connectSlackPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectSlackPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.slack.connect.post(input)
        )
    },
}
