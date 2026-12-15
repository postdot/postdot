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
 */
export async function checkNostrRelayDestination(
    relay: string,
    options: NostrRelayDestinationOptions = {}
): Promise<NostrRelayDestinationVerdict> {
    let host: string
    try {
        if (isNostrLoopbackRelay(relay)) return { kind: 'allowed' }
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
        // addresses a resolved name is allowed to be, so it fails open here.
        return { kind: 'unresolved' }
    }
    if (addresses.length === 0) return { kind: 'unresolved' }
    const restricted = addresses.filter(
        address => classifyNetworkAddress(address.address) !== 'public'
    )
    return restricted.length === 0
        ? { kind: 'allowed' }
        : { kind: 'denied', addresses: restricted.map(address => address.address) }
}
