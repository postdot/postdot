import { wordpressChannelProfile } from '@postdot/wordpress'

import type { ProviderWorkerContext } from '../worker-context'
import { wordpressPublisherConnectionPolicy } from './connection-policy'
import { createWordPressProviderAdapter } from './worker'

export const wordpressModule = {
    id: 'wordpress',
    connection: wordpressPublisherConnectionPolicy,
    profile: wordpressChannelProfile,
} as const

export const createWordPressAdapters = ({ fetcher }: ProviderWorkerContext) => [
    createWordPressProviderAdapter({ fetcher }),
]
