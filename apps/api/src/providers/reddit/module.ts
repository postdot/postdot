import { redditChannelProfile } from '@postdot/reddit'

import type { ProviderWorkerContext } from '../worker-context'
import { redditPublisherConnectionPolicy } from './connection-policy'
import { createRedditProviderAdapter } from './worker'

export const redditModule = {
    id: 'reddit',
    connection: redditPublisherConnectionPolicy,
    profile: redditChannelProfile,
} as const

export const createRedditAdapters = ({ fetcher }: ProviderWorkerContext) => [
    createRedditProviderAdapter({ fetcher }),
]
