import { misskeyChannelProfile } from '@postdot/misskey'

import type { ProviderWorkerContext } from '../worker-context'
import { misskeyPublisherConnectionPolicy } from './connection-policy'
import { createMisskeyProviderAdapter } from './worker'

export const misskeyModule = {
    id: 'misskey',
    connection: misskeyPublisherConnectionPolicy,
    profile: misskeyChannelProfile,
} as const

export const createMisskeyAdapters = ({ fetcher }: ProviderWorkerContext) => [
    createMisskeyProviderAdapter({ fetcher }),
]
