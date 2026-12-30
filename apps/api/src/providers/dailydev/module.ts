import { DAILYDEV_EXECUTION_CONTRACT_REVISION, dailydevChannelProfile } from '@postdot/dailydev'

import type { ProviderWorkerContext } from '../worker-context'
import { dailydevPublisherConnectionPolicy } from './connection-policy'
import { createDailydevProviderAdapter } from './worker'

export const dailydevModule = {
    id: 'dailydev',
    connection: dailydevPublisherConnectionPolicy,
    profile: dailydevChannelProfile,
} as const

export const createDailydevAdapters = (_context: ProviderWorkerContext) => [createDevAdapter()]

function createDevAdapter() {
    return createDailydevProviderAdapter({ revision: DAILYDEV_EXECUTION_CONTRACT_REVISION })
}
