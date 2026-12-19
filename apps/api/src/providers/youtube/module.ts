import type { PublisherConnectionPolicy } from '@postdot/db'
import { youtubeChannelProfile } from '@postdot/youtube'

import type { PostPublishCheckFactory } from '../../modules/workflow/post-publish-checks'
import type { ProviderWorkerContext } from '../worker-context'
import { youtubeApplicationPolicy } from './application-policy'
import { youTubeConnectionHealthPolicy } from './connection-health'
import { createYouTubeProcessingTracker } from './processing'
import { youtubeSetup } from './setup'
import { createYouTubeProviderAdapter } from './worker'

const connection: PublisherConnectionPolicy = {
    defaultDestination: credential => ({
        type: 'channel',
        id: credential.externalAccountId,
        name: credential.externalAccountName,
    }),
    validateDestination: destination =>
        destination.type === 'channel' &&
        /^UC[A-Za-z0-9_-]{22}$/.test(destination.id) &&
        (destination.name === null || destination.name.trim().length > 0),
}

export const youtubeModule = {
    id: 'youtube',
    health: youTubeConnectionHealthPolicy,
    connection,
    application: youtubeApplicationPolicy,
    profile: youtubeChannelProfile,
    setup: youtubeSetup,
} as const

export const createYouTubeAdapters = ({ publisher }: ProviderWorkerContext) => [
    createYouTubeProviderAdapter(publisher),
]

export const createYouTubePostPublishChecks: PostPublishCheckFactory<ProviderWorkerContext> = ({
    publisher,
}) => [createYouTubeProcessingTracker({ runtime: publisher })]
