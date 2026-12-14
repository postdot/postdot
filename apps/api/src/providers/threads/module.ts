import { threadsChannelProfile } from '@postdot/threads'

import type { ProviderWorkerContext } from '../worker-context'
import { threadsPublisherConnectionPolicy } from './connection-policy'
import { createThreadsProviderAdapter } from './worker'

export const threadsModule = {
    id: 'threads',
    connection: threadsPublisherConnectionPolicy,
    profile: threadsChannelProfile,
} as const

export const createThreadsAdapters = ({ fetcher, threadsFetcher }: ProviderWorkerContext) => [
    createThreadsProviderAdapter({ fetcher: threadsFetcher ?? fetcher }),
]
