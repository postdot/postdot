import { matrixChannelProfile } from '@postdot/matrix'

import type { ProviderWorkerContext } from '../worker-context'
import { matrixPublisherConnectionPolicy } from './connection-policy'
import { createMatrixProviderAdapter } from './worker'

export const matrixModule = {
    id: 'matrix',
    connection: matrixPublisherConnectionPolicy,
    profile: matrixChannelProfile,
} as const

export const createMatrixAdapters = ({ fetcher }: ProviderWorkerContext) => [
    createMatrixProviderAdapter({ fetcher }),
]
