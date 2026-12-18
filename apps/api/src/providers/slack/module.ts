import { slackChannelProfile } from '@postdot/slack'

import type { ProviderWorkerContext } from '../worker-context'
import { slackPublisherConnectionPolicy } from './connection-policy'
import { createSlackProviderAdapter } from './worker'

export const slackModule = {
    id: 'slack',
    connection: slackPublisherConnectionPolicy,
    profile: slackChannelProfile,
} as const

export const createSlackAdapters = ({ fetcher }: ProviderWorkerContext) => [
    createSlackProviderAdapter({ fetcher }),
]
