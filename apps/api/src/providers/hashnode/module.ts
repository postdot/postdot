import { hashnodeChannelProfile } from '@postdot/hashnode'

import type { ProviderWorkerContext } from '../worker-context'
import { hashnodePublisherConnectionPolicy } from './connection-policy'
import { createHashnodeProviderAdapter } from './worker'

export const hashnodeModule = {
    id: 'hashnode',
    connection: hashnodePublisherConnectionPolicy,
    profile: hashnodeChannelProfile,
} as const

export const createHashnodeAdapters = ({ fetcher }: ProviderWorkerContext) => [
    createHashnodeProviderAdapter({ fetcher }),
]
