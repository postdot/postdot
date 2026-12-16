import type { PrivateDestinationRule } from '@postdot/custom-http'
import type { NostrPublisherOptions } from '@postdot/nostr'

/**
 * The publisher options for the API entry point: the operator's
 * private-destination rules from configuration, unchanged. A relay socket
 * reaches the same networks as the outbound HTTP fetchers, so it is
 * governed by the same per-host, per-port, per-scheme rules (ws against
 * http rules, wss against https rules) rather than a blanket opt-in.
 */
export function createNostrPublisherOptions(
    privateDestinations: readonly PrivateDestinationRule[]
): NostrPublisherOptions {
    return { privateDestinations }
}
