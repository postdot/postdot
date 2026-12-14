import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const pinterestApi = {
    async connectPinterestPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectPinterestPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.pinterest.connect.post(input)
        )
    },
}
