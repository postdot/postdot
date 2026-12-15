import type { PublisherConnectionPolicy } from '@postdot/db'
import { formatNostrRelayList, normalizeNostrRelayList, parseNostrRelayList } from '@postdot/nostr'

/**
 * A Nostr connection stores its relay set in the one configuration column a
 * connection has, separated by spaces: relay addresses never contain one, so
 * the set survives a save and a reload without another table.
 */
export function normalizeNostrRelayEndpoint(endpointUrl: string): string | null {
    try {
        return formatNostrRelayList(normalizeNostrRelayList(parseNostrRelayList(endpointUrl)))
    } catch {
        return null
    }
}

export const nostrPublisherConnectionPolicy: PublisherConnectionPolicy = {
    endpointUrlRequired: true,
    normalizeEndpointUrl: normalizeNostrRelayEndpoint,
    defaultDestination: credential => ({
        type: 'account',
        id: credential.externalAccountId,
        name: credential.externalAccountName,
    }),
    validateDestination: destination =>
        destination.type === 'account' &&
        destination.id.trim().length > 0 &&
        !/\s/u.test(destination.id) &&
        (destination.name === null || destination.name.trim().length > 0),
}
