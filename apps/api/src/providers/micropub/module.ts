import { micropubChannelProfile } from '@postdot/micropub'

import type { ProviderWorkerContext } from '../worker-context'
import { micropubPublisherConnectionPolicy } from './connection-policy'
import { createMicropubProviderAdapter } from './worker'

export const micropubModule = {
    id: 'micropub',
    connection: micropubPublisherConnectionPolicy,
    profile: micropubChannelProfile,
} as const

export const createMicropubAdapters = ({ fetcher, micropubFetcher }: ProviderWorkerContext) => [
    createMicropubProviderAdapter({ fetcher: micropubFetcher ?? fetcher }),
]
