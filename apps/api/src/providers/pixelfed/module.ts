import { pixelfedChannelProfile } from '@postdot/pixelfed'

import type { ProviderWorkerContext } from '../worker-context'
import { pixelfedPublisherConnectionPolicy } from './connection-policy'
import { createPixelfedProviderAdapter } from './worker'

export const pixelfedModule = {
    id: 'pixelfed',
    connection: pixelfedPublisherConnectionPolicy,
    profile: pixelfedChannelProfile,
} as const

export const createPixelfedAdapters = ({ fetcher, pixelfedFetcher }: ProviderWorkerContext) => [
    createPixelfedProviderAdapter({ fetcher: pixelfedFetcher ?? fetcher }),
]
