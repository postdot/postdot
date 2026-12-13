import { ghostChannelProfile } from '@postdot/ghost'

import type { ProviderWorkerContext } from '../worker-context'
import { ghostPublisherConnectionPolicy } from './connection-policy'
import { createGhostProviderAdapter } from './worker'

export const ghostModule = {
    id: 'ghost',
    connection: ghostPublisherConnectionPolicy,
    profile: ghostChannelProfile,
} as const

export const createGhostAdapters = ({ fetcher }: ProviderWorkerContext) => [
    createGhostProviderAdapter({ fetcher }),
]
