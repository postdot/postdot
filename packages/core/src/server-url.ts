/**
 * Normalize a user typed server address to an origin without a trailing
 * slash. A bare host defaults to https, so a typed public address never
 * sends credentials in cleartext. An explicit http address is kept only
 * for loopback, private-range, and `.local` hosts; public http returns
 * null so the caller can explain that https is required there.
 */
export function normalizeServerUrl(input: string): string | null {
    const trimmed = input.trim()
    if (trimmed.length === 0) return null
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    try {
        const url = new URL(withScheme)
        if (url.username.length > 0 || url.password.length > 0) return null
        if (url.pathname !== '/' && url.pathname.length > 0) return null
        if (url.protocol === 'http:' && !isLocalOrPrivateHost(url.origin)) return null
        return url.origin
    } catch {
        return null
    }
}

/** True when the typed address explicitly uses plain http for a public host. */
export function isPublicHttpServerUrl(input: string): boolean {
    const trimmed = input.trim()
    if (!/^http:\/\//i.test(trimmed)) return false
    try {
        return !isLocalOrPrivateHost(new URL(trimmed).origin)
    } catch {
        return false
    }
}

/**
 * True for loopback, private-range and `.local` hosts where plain http is a
 * deliberate local setup. Ranges: 10/8, 172.16/12, 192.168/16, 127/8, `::1`,
 * fc00::/7. Public lookalikes such as 172.15.x or 192.168.example.com stay
 * false, so the caller can warn about plain http everywhere else.
 */
export function isLocalOrPrivateHost(serverUrl: string): boolean {
    try {
        const hostname = new URL(serverUrl).hostname
            .replace(/^\[|\]$/g, '')
            .toLowerCase()
            .replace(/\.$/, '')
        if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true
        if (hostname.endsWith('.local')) return true
        if (hostname === '::1' || hostname === '::' || hostname === '0.0.0.0') return true
        if (isUniqueLocalIpv6(hostname)) return true
        if (isLinkLocalIpv6(hostname)) return true
        return isPrivateIpv4(hostname)
    } catch {
        return false
    }
}

function isPrivateIpv4(hostname: string): boolean {
    const parts = hostname.split('.')
    if (parts.length !== 4) return false
    const octets: number[] = []
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) return false
        const value = Number(part)
        if (value > 255) return false
        octets.push(value)
    }
    const [first, second] = octets as [number, number, number, number]
    return (
        first === 10 ||
        first === 127 ||
        (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && second === 168)
    )
}

/** fc00::/7: the first seven bits of the first hextet are `1111110`. */
function isUniqueLocalIpv6(hostname: string): boolean {
    if (!hostname.includes(':')) return false
    const firstHextet = hostname.split(':')[0] ?? ''
    if (!/^[0-9a-f]{1,4}$/i.test(firstHextet)) return false
    return (Number.parseInt(firstHextet, 16) & 0xfe00) === 0xfc00
}

/** fe80::/10 link-local: the first ten bits of the first hextet are `1111111010`. */
function isLinkLocalIpv6(hostname: string): boolean {
    if (!hostname.includes(':')) return false
    const firstHextet = hostname.split(':')[0] ?? ''
    if (!/^[0-9a-f]{1,4}$/i.test(firstHextet)) return false
    return (Number.parseInt(firstHextet, 16) & 0xffc0) === 0xfe80
}
