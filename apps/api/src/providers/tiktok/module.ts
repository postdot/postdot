import type { PublisherConnectionPolicy } from '@postdot/db'
import { tiktokChannelProfile } from '@postdot/tiktok'

import type { ProviderWorkerContext } from '../worker-context'
import { tikTokConnectionHealthPolicy } from './connection-health'
import { tiktokSetup } from './setup'
import { createTikTokProviderAdapter } from './worker'

const connection: PublisherConnectionPolicy = {
    defaultDestination: credential => ({
        type: 'account',
        id: credential.externalAccountId,
        name: credential.externalAccountName,
    }),
    validateDestination: destination =>
        destination.type === 'account' &&
        destination.id.trim().length > 0 &&
        !/\s/.test(destination.id) &&
        destination.id.length <= 255 &&
        (destination.name === null || destination.name.trim().length > 0),
}

export const tiktokModule = {
    id: 'tiktok',
    health: tikTokConnectionHealthPolicy,
    connection,
    profile: tiktokChannelProfile,
    setup: tiktokSetup,
} as const

export const createTikTokAdapters = ({ publisher }: ProviderWorkerContext) => [
    createTikTokProviderAdapter(publisher),
]
