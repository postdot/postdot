import { threadsChannelProfile } from '@postdot/threads'

import type { ProviderWorkerContext } from '../worker-context'
import { threadsConnectionHealthPolicy } from './connection-health'
import { threadsPublisherConnectionPolicy } from './connection-policy'
import { threadsSetup } from './setup'
import { createThreadsProviderAdapter } from './worker'

export const threadsModule = {
    id: 'threads',
    health: threadsConnectionHealthPolicy,
    connection: threadsPublisherConnectionPolicy,
    profile: threadsChannelProfile,
    setup: threadsSetup,
} as const

export const createThreadsAdapters = ({ fetcher, threadsFetcher }: ProviderWorkerContext) => [
    createThreadsProviderAdapter({ fetcher: threadsFetcher ?? fetcher }),
]
