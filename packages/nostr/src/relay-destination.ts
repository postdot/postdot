import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

import {
    classifyNetworkAddress,
    type ResolvedNetworkAddress,
    type ResolveHostname,
} from '@postdot/custom-http'

import { isNostrLoopbackRelay, readNostrRelayHost } from './relay-url'

export type NostrRelayDestinationVerdict =
    | { readonly kind: 'allowed' }
    | { readonly kind: 'denied'; readonly addresses: readonly string[] }
    | { readonly kind: 'unresolved' }

export interface NostrRelayDestinationOptions {
    readonly resolveHostname?: ResolveHostname
    /**
     * The operator's `privateDestinations` policy, as the outbound HTTP fetchers
     * receive it. A relay socket is not an HTTP request, so it carries no rule
     * list of its own: the installation either allows private destinations or
     * it does not, and a self-hosted relay is a private destination. Off by
     * default, so a public relay is the only thing a stock installation opens.
     */
    readonly allowPrivateDestinations?: boolean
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

/**
 * The relay destination rule applied to the address rather than to the name.
 * `wss://10.0.0.5.sslip.io` is a public-looking name whose A record is the
 * installation's own network address, so testing the hostname string alone
 * reaches a private relay. Resolving the host and judging every address is the
 * same rule the outbound HTTP fetcher applies, and a socket that lands on a
 * private, loopback, link-local or unique-local address is refused for the
 * same reason: a public relay is never one of those.
 *
 * Loopback is not a special case either. `ws://127.0.0.1:7777` is how a
 * development relay runs, and it is also how a request reaches whatever else
 * listens on the installation's own loopback interface, so it stays closed
 * unless the operator opted into private destinations.
 */
export async function checkNostrRelayDestination(
    relay: string,
    options: NostrRelayDestinationOptions = {}
): Promise<NostrRelayDestinationVerdict> {
    const allowPrivateDestinations = options.allowPrivateDestinations === true
    let host: string
    try {
        // A loopback name is loopback by definition: no resolver can decide
        // otherwise, and `.localhost` need not resolve at all.
        if (allowPrivateDestinations && isNostrLoopbackRelay(relay)) return { kind: 'allowed' }
        host = readNostrRelayHost(relay)
    } catch {
        // Not a URL this rule can read; the socket reports it as unusable.
        return { kind: 'unresolved' }
    }
    let addresses: readonly ResolvedNetworkAddress[]
    try {
        addresses = await (options.resolveHostname ?? defaultResolveHostname)(host)
    } catch {
        // A name that does not resolve is a reachability problem the socket
        // reports as an unreachable relay. This rule only decides which
        // addresses a resolved name is allowed to be, so it cannot judge one
        // it never saw. Callers that must not send on a guess treat
        // `unresolved` as a refusal.
        return { kind: 'unresolved' }
    }
    if (addresses.length === 0) return { kind: 'unresolved' }
    const classifications = addresses.map(address => classifyNetworkAddress(address.address))
    // An instance's metadata endpoint is never a relay, on any installation:
    // the private-destination policy governs the operator's own network, not
    // the credentials the platform hands out at 169.254.169.254.
    const metadata = addresses.filter((_, index) => classifications[index] === 'metadata')
    if (metadata.length > 0) {
        return { kind: 'denied', addresses: metadata.map(address => address.address) }
    }
    if (allowPrivateDestinations) return { kind: 'allowed' }
    const restricted = addresses.filter((_, index) => classifications[index] !== 'public')
    return restricted.length === 0
        ? { kind: 'allowed' }
        : { kind: 'denied', addresses: restricted.map(address => address.address) }
}
