import { lemmyChannelProfile } from '@postdot/lemmy'

import type { ProviderWorkerContext } from '../worker-context'
import { lemmyPublisherConnectionPolicy } from './connection-policy'
import { createLemmyProviderAdapter } from './worker'

export const lemmyModule = {
    id: 'lemmy',
    connection: lemmyPublisherConnectionPolicy,
    profile: lemmyChannelProfile,
} as const

export const createLemmyAdapters = ({ fetcher, lemmyFetcher }: ProviderWorkerContext) => [
    createLemmyProviderAdapter({ fetcher: lemmyFetcher ?? fetcher }),
]
