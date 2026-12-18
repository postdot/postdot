import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

import {
    evaluatePrivateDestinationPolicy,
    type PrivateDestinationRule,
    type ResolvedNetworkAddress,
    type ResolveHostname,
} from '@postdot/custom-http'

import { readNostrRelayEndpoint, type NostrRelayEndpoint } from './relay-url'

export type NostrRelayDestinationVerdict =
    | {
          readonly kind: 'allowed'
          /** The relay address as host, port and scheme, for the pinned connect. */
          readonly endpoint: NostrRelayEndpoint
          readonly addresses: readonly ResolvedNetworkAddress[]
          /** The address the socket must reach: the first verified one. */
          readonly selectedAddress: ResolvedNetworkAddress
      }
    | { readonly kind: 'denied'; readonly addresses: readonly string[] }
    | { readonly kind: 'unresolved' }

export interface NostrRelayDestinationOptions {
    readonly resolveHostname?: ResolveHostname
    /**
     * The operator's `privateDestinations` rules — the same list the outbound
     * HTTP fetchers receive. A relay socket is not an HTTP request, but it
     * reaches the same networks, so it is governed by the same per-host,
     * per-port, per-scheme rules instead of a blanket opt-in: a rule that
     * allows one private HTTP destination does not allow a relay anywhere
     * else. A `ws:` scheme is matched against `http` rules and `wss:`
     * against `https` rules, the encrypted and plaintext counterparts.
     * Empty by default, so a public relay is the only thing a stock
     * installation opens and a loopback relay needs a rule naming it.
     */
    readonly privateDestinations?: readonly PrivateDestinationRule[]
}

function defaultResolveHostname(hostname: string): Promise<readonly ResolvedNetworkAddress[]> {
    const family = isIP(hostname)
    if (family !== 0) {
        return Promise.resolve([{ address: hostname, family: family as 4 | 6 }])
    }
    return dnsLookup(hostname, { all: true, verbatim: true }).then(addresses =>
        addresses.map(address => ({ address: address.address, family: address.family as 4 | 6 }))
    )
}

function isValidResolvedAddress(value: ResolvedNetworkAddress): boolean {
    return (value.family === 4 || value.family === 6) && isIP(value.address) === value.family
}

/**
 * The relay destination rule applied to the address rather than to the name.
 * `wss://10.0.0.5.sslip.io` is a public-looking name whose A record is the
 * installation's own network address, so testing the hostname string alone
 * reaches a private relay. Resolving the host and judging every address with
 * the same policy the outbound HTTP fetcher applies
 * (`evaluatePrivateDestinationPolicy`) is what keeps a name from smuggling a
 * socket into a private, loopback, link-local or unique-local address.
 *
 * Loopback is not a special case either. `ws://127.0.0.1:7777` is how a
 * development relay runs, and it is also how a request reaches whatever else
 * listens on the installation's own loopback interface, so it stays closed
 * unless an operator rule matches that host, port and scheme. A name the
 * resolver cannot confirm is `unresolved`, and callers that must not send on
 * a guess treat that as a refusal.
 */
export async function checkNostrRelayDestination(
    relay: string,
    options: NostrRelayDestinationOptions = {}
): Promise<NostrRelayDestinationVerdict> {
    let endpoint: NostrRelayEndpoint
    try {
        endpoint = readNostrRelayEndpoint(relay)
    } catch {
        // Not a URL this rule can read; the socket reports it as unusable.
        return { kind: 'unresolved' }
    }
    let addresses: readonly ResolvedNetworkAddress[]
    try {
        addresses = await (options.resolveHostname ?? defaultResolveHostname)(endpoint.hostname)
    } catch {
        // A name that does not resolve is a reachability problem the socket
        // reports as an unreachable relay. This rule only decides which
        // addresses a resolved name is allowed to be, so it cannot judge one
        // it never saw. Callers that must not send on a guess treat
        // `unresolved` as a refusal.
        return { kind: 'unresolved' }
    }
    if (addresses.length === 0 || addresses.some(address => !isValidResolvedAddress(address))) {
        return { kind: 'unresolved' }
    }
    const decision = evaluatePrivateDestinationPolicy({
        endpoint: {
            hostname: endpoint.hostname,
            port: endpoint.port,
            scheme: endpoint.scheme === 'wss' ? 'https' : 'http',
        },
        addresses,
        privateDestinations: options.privateDestinations ?? [],
    })
    if (!decision.allowed) {
        return { kind: 'denied', addresses: decision.deniedAddresses }
    }
    return { kind: 'allowed', endpoint, addresses, selectedAddress: addresses[0]! }
}
