import type { PublisherConnectionPolicy } from '@postdot/db'
import { isMatrixRoomId, normalizeMatrixHomeserverUrl } from '@postdot/matrix'

export const matrixPublisherConnectionPolicy: PublisherConnectionPolicy = {
    endpointUrlRequired: true,
    normalizeEndpointUrl(endpointUrl) {
        try {
            return normalizeMatrixHomeserverUrl(endpointUrl)
        } catch {
            return null
        }
    },
    validateDestination: destination =>
        destination.type === 'channel' &&
        isMatrixRoomId(destination.id.trim()) &&
        (destination.name === null || destination.name.trim().length > 0),
}
