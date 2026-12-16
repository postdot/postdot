import { NOSTR_MAX_RELAY_COUNT, NOSTR_MAX_RELAY_URL_LENGTH } from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])
const IPV4_MAPPED_PREFIX = '::ffff:'

function unwrapHostname(url: URL): string {
    // A trailing dot names the same host to DNS, so it must not slip past the
    // suffix and range rules below.
    return url.hostname
        .replace(/^\[|\]$/g, '')
        .replace(/\.+$/u, '')
        .toLowerCase()
}

function isLoopbackHostname(hostname: string): boolean {
    return LOOPBACK_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost')
}

function isPrivateIpv4(hostname: string): boolean {
    const parts = hostname.split('.')
    if (parts.length !== 4) return false
    const octets = parts.map(part => Number(part))
    if (octets.some(octet => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false
    const [first, second] = octets as [number, number, number, number]
    return (
        first === 10 ||
        first === 127 ||
        first === 0 ||
        (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && second === 168) ||
        (first === 169 && second === 254) ||
        (first === 100 && second >= 64 && second <= 127)
    )
}

/**
 * The IPv4 address an IPv4-mapped IPv6 literal carries, or null when the host
 * is not one. The URL parser rewrites `[::ffff:10.0.0.5]` to the compressed
 * hex form `[::ffff:a00:5]`, so the dotted tail is not what arrives here.
 */
function ipv4FromMappedHostname(hostname: string): string | null {
    if (!hostname.startsWith(IPV4_MAPPED_PREFIX)) return null
    const tail = hostname.slice(IPV4_MAPPED_PREFIX.length)
    if (tail.includes('.')) return tail
    const groups = tail.split(':')
    if (groups.length !== 2) return null
    const high = Number.parseInt(groups[0] ?? '', 16)
    const low = Number.parseInt(groups[1] ?? '', 16)
    if (!Number.isInteger(high) || !Number.isInteger(low)) return null
    if (high < 0 || high > 0xff_ff || low < 0 || low > 0xff_ff) return null
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')
}

/**
 * Whether a hostname names a private, loopback, link-local or mDNS
 * destination. Store-time normalization uses it for one decision only:
 * plain `ws://` is accepted for such hosts (a development or LAN relay),
 * never for a public one. Whether any relay may actually be reached is
 * the destination rule's decision, not this one's: a private relay address
 * is stored like any other, and `checkNostrRelayDestination` applies the
 * operator's private-destination rules to the resolved address, so it
 * stays closed unless a rule matches that host, port and scheme.
 */
function isPrivateHostname(hostname: string): boolean {
    if (hostname.length === 0) return true
    if (isLoopbackHostname(hostname)) return true
    if (hostname.endsWith('.local') || hostname.endsWith('.internal')) return true
    if (isPrivateIpv4(hostname)) return true
    const mapped = ipv4FromMappedHostname(hostname)
    if (mapped !== null) return isPrivateHostname(mapped)
    // Only an IPv6 literal carries a colon; a name without one is a DNS name,
    // which resolves through DNS and is not judged by its first two letters.
    if (!hostname.includes(':')) return false
    return (
        hostname === '::' ||
        hostname.startsWith('fc') ||
        hostname.startsWith('fd') ||
        hostname.startsWith('fe80:')
    )
}

/**
 * Normalize one relay address to its origin. `wss://` is accepted for any
 * host; `ws://` only for a private, loopback, link-local or mDNS host,
 * which is how a development or LAN relay runs. A private host is stored
 * without prejudice: whether a socket may reach it is the destination
 * policy's decision at connect time (a matching operator rule admits it,
 * exactly like a custom HTTP channel, and a metadata address is refused
 * under every rule). Embedded credentials, query strings, fragments and
 * sub-paths are rejected so a stored relay is always a plain socket origin.
 */
export function normalizeNostrRelayUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > NOSTR_MAX_RELAY_URL_LENGTH) {
        throw new TypeError('Nostr relay URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Nostr relay URL is invalid')
    }
    const hostname = unwrapHostname(url)
    if (hostname.length === 0) throw new TypeError('Nostr relay URL is invalid')

    if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && isPrivateHostname(hostname))) {
        throw new TypeError('Nostr relay URL must be a wss: address, or ws: to a private host')
    }
    if (
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.search.length > 0 ||
        url.hash.length > 0 ||
        (url.pathname !== '/' && url.pathname !== '')
    ) {
        throw new TypeError('Nostr relay URL must be an origin without credentials')
    }
    return url.origin
}

export function isNostrRelayUrl(value: string): boolean {
    try {
        normalizeNostrRelayUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * The host a normalized relay URL names, without the brackets around an IPv6
 * literal and without a trailing dot. Resolution and the WebSocket both need
 * the same spelling of the host, so they read it here.
 */
export function readNostrRelayHost(relay: string): string {
    return unwrapHostname(new URL(relay))
}

/**
 * Whether a relay address names a loopback host: `ws://127.0.0.1` is how a
 * development and test relay runs. Naming loopback is not permission to
 * reach it — the destination rule still decides, per operator rule.
 */
export function isNostrLoopbackRelay(relay: string): boolean {
    return isLoopbackHostname(readNostrRelayHost(relay))
}

/** The parts of a relay address the destination policy judges. */
export interface NostrRelayEndpoint {
    readonly hostname: string
    readonly port: number
    readonly scheme: 'ws' | 'wss'
}

/**
 * Read a relay address as host, port and scheme: the same three things the
 * private-destination rules match on for an HTTP endpoint, with the scheme's
 * default port filled in. Throws when the value is not a `ws:` or `wss:`
 * address with a usable host and port.
 */
export function readNostrRelayEndpoint(relay: string): NostrRelayEndpoint {
    const url = new URL(relay)
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
        throw new TypeError('Nostr relay URL must use ws or wss')
    }
    const hostname = unwrapHostname(url)
    if (hostname.length === 0) throw new TypeError('Nostr relay URL hostname is blank')
    const scheme = url.protocol === 'wss:' ? 'wss' : 'ws'
    const port = url.port.length === 0 ? (scheme === 'wss' ? 443 : 80) : Number(url.port)
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
        throw new TypeError('Nostr relay URL port is invalid')
    }
    return { hostname, port, scheme }
}

/**
 * Normalize the relay set a person configured. Repeats collapse, order is
 * preserved, and the count stays within the one relay to ten relays the
 * contract publishes to.
 */
export function normalizeNostrRelayList(values: readonly string[]): readonly string[] {
    if (!Array.isArray(values)) throw new TypeError('Nostr relays are invalid')
    const relays: string[] = []
    for (const value of values) {
        if (typeof value !== 'string') throw new TypeError('Nostr relays are invalid')
        const relay = normalizeNostrRelayUrl(value)
        if (!relays.includes(relay)) relays.push(relay)
    }
    if (relays.length === 0 || relays.length > NOSTR_MAX_RELAY_COUNT) {
        throw new TypeError('Nostr relays are invalid')
    }
    return relays
}

/** Relays split one per line, the shape the connection dialog accepts. */
export function parseNostrRelayText(value: string): string[] {
    return value
        .split(/\r?\n|,/u)
        .map(line => line.trim())
        .filter(line => line.length > 0)
}

/**
 * A connection stores its relay set in the one configuration column a
 * publisher connection has. URLs never contain a space, so the set survives
 * storage and reload without a second table.
 */
export function formatNostrRelayList(relays: readonly string[]): string {
    return relays.join(' ')
}

export function parseNostrRelayList(endpointUrl: string): string[] {
    return endpointUrl
        .split(/\s+/u)
        .map(relay => relay.trim())
        .filter(relay => relay.length > 0)
}
