import type { WebApiRequests } from '@postdot/client'

import { client, unwrap } from '@/lib/api-transport'
export const matrixApi = {
    async connectMatrixPublisher(
        projectId: string,
        channelId: string,
        input: WebApiRequests['connectMatrixPublisher']
    ) {
        return unwrap(
            await client.api
                .projects({ projectId })
                .channels({ channelId })
                .publisher.matrix.connect.post(input)
        )
    },
}
