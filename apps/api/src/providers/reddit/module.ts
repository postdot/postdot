import { redditChannelProfile } from '@postdot/reddit'

import type { ProviderWorkerContext } from '../worker-context'
import { redditConnectionHealthPolicy } from './connection-health'
import { redditPublisherConnectionPolicy } from './connection-policy'
import { redditSetup } from './setup'
import { createRedditProviderAdapter } from './worker'

export const redditModule = {
    id: 'reddit',
    health: redditConnectionHealthPolicy,
    connection: redditPublisherConnectionPolicy,
    profile: redditChannelProfile,
    setup: redditSetup,
} as const

export const createRedditAdapters = ({ fetcher }: ProviderWorkerContext) => [
    createRedditProviderAdapter({ fetcher }),
]
