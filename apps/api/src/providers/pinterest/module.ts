import { pinterestChannelProfile } from '@postdot/pinterest'

import type { ProviderWorkerContext } from '../worker-context'
import { pinterestConnectionHealthPolicy } from './connection-health'
import { pinterestPublisherConnectionPolicy } from './connection-policy'
import { pinterestSetup } from './setup'
import { createPinterestProviderAdapter } from './worker'

export const pinterestModule = {
    id: 'pinterest',
    health: pinterestConnectionHealthPolicy,
    connection: pinterestPublisherConnectionPolicy,
    profile: pinterestChannelProfile,
    setup: pinterestSetup,
} as const

export const createPinterestAdapters = ({ fetcher, pinterestFetcher }: ProviderWorkerContext) => [
    createPinterestProviderAdapter({ fetcher: pinterestFetcher ?? fetcher }),
]
