import { discourseChannelProfile } from '@postdot/discourse'

import type { ProviderWorkerContext } from '../worker-context'
import { discoursePublisherConnectionPolicy } from './connection-policy'
import { createDiscourseProviderAdapter } from './worker'

export const discourseModule = {
    id: 'discourse',
    connection: discoursePublisherConnectionPolicy,
    profile: discourseChannelProfile,
} as const

export const createDiscourseAdapters = ({ fetcher, discourseFetcher }: ProviderWorkerContext) => [
    createDiscourseProviderAdapter({ fetcher: discourseFetcher ?? fetcher }),
]
