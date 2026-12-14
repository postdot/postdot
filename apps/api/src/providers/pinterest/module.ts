import { pinterestChannelProfile } from '@postdot/pinterest'

import type { ProviderWorkerContext } from '../worker-context'
import { pinterestPublisherConnectionPolicy } from './connection-policy'
import { createPinterestProviderAdapter } from './worker'

export const pinterestModule = {
    id: 'pinterest',
    connection: pinterestPublisherConnectionPolicy,
    profile: pinterestChannelProfile,
} as const

export const createPinterestAdapters = ({ fetcher, pinterestFetcher }: ProviderWorkerContext) => [
    createPinterestProviderAdapter({ fetcher: pinterestFetcher ?? fetcher }),
]
