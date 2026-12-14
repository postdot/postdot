import { mediumChannelProfile } from '@postdot/medium'

import type { ProviderWorkerContext } from '../worker-context'
import { mediumPublisherConnectionPolicy } from './connection-policy'
import { createMediumProviderAdapter } from './worker'

export const mediumModule = {
    id: 'medium',
    connection: mediumPublisherConnectionPolicy,
    profile: mediumChannelProfile,
} as const

export const createMediumAdapters = ({ fetcher, mediumFetcher }: ProviderWorkerContext) => [
    createMediumProviderAdapter({ fetcher: mediumFetcher ?? fetcher }),
]
