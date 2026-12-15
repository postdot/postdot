import { nostrChannelProfile } from '@postdot/nostr'

import type { ProviderWorkerContext } from '../worker-context'
import { nostrPublisherConnectionPolicy } from './connection-policy'
import { createNostrProviderAdapter } from './worker'

export const nostrModule = {
    id: 'nostr',
    connection: nostrPublisherConnectionPolicy,
    profile: nostrChannelProfile,
} as const

/**
 * A Nostr relay is a WebSocket, not an HTTP endpoint, so this adapter takes no
 * shared fetcher: the package owns its destination rule and the adapter owns
 * the socket options.
 */
export const createNostrAdapters = (_context: ProviderWorkerContext) => [
    createNostrProviderAdapter(),
]
