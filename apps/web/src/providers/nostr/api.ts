import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'

export const nostrApi = {
    async connectNostrPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectNostrPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.nostr.connect.post(input)
        )
    },
}
