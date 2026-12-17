import { threadsChannelProfile } from '@postdot/threads'

import type { ProviderWorkerContext } from '../worker-context'
import { threadsPublisherConnectionPolicy } from './connection-policy'
import { threadsSetup } from './setup'
import { createThreadsProviderAdapter } from './worker'

export const threadsModule = {
    id: 'threads',
    connection: threadsPublisherConnectionPolicy,
    profile: threadsChannelProfile,
    setup: threadsSetup,
} as const

export const createThreadsAdapters = ({ fetcher, threadsFetcher }: ProviderWorkerContext) => [
    createThreadsProviderAdapter({ fetcher: threadsFetcher ?? fetcher }),
]
