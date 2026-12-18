import { PIXELFED_MAX_ACCESS_TOKEN_LENGTH, PIXELFED_MAX_INSTANCE_URL_LENGTH } from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

/**
 * Cloud metadata services answer on link-local addresses and on a handful of
 * well-known names. A self-hosted installation URL never names them, so the
 * shape check rejects them before any outbound request is attempted.
 */
const BLOCKED_HOSTNAMES = new Set([
    'instance-data',
    'metadata',
    'metadata.azure.com',
    'metadata.google',
    'metadata.google.internal',
])

function hasWhitespaceOrControl(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x20 || code === 0x7f) return true
    }
    return /\s/u.test(value)
}

function parseIpv4(hostname: string): readonly number[] | null {
    const parts = hostname.split('.')
    if (parts.length !== 4) return null
    const octets: number[] = []
    for (const part of parts) {
        if (!/^\d{1,3}$/u.test(part)) return null
        const octet = Number(part)
        if (octet > 255) return null
        octets.push(octet)
    }
    return octets
}

/** Link-local covers the AWS, GCP and Azure instance metadata endpoints. */
function isLinkLocalIpv4(octets: readonly number[]): boolean {
    return octets[0] === 169 && octets[1] === 254
}

function isBlockedHostname(hostname: string): boolean {
    if (BLOCKED_HOSTNAMES.has(hostname)) return true
    if (hostname.endsWith('.localhost') || hostname.endsWith('.local')) return true
    if (hostname.includes(':')) {
        // Only the loopback literal is a developer installation; every other
        // IPv6 form can address an internal service without a DNS name.
        return hostname !== '::1'
    }
    const octets = parseIpv4(hostname)
    return octets !== null && isLinkLocalIpv4(octets)
}

/**
 * Normalize a Pixelfed installation URL to its origin. HTTPS is required except
 * for loopback HTTP used by local development. Trailing slashes are stripped so
 * callers can append `/api/v1/...`. Embedded credentials, query strings,
 * fragments, non-root paths, and link-local or metadata hosts are rejected.
 * Callers still route requests through Postdot's outbound fetcher, which governs
 * the remaining private destinations for an installation.
 */
export function normalizePixelfedInstanceUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > PIXELFED_MAX_INSTANCE_URL_LENGTH) {
        throw new TypeError('Pixelfed installation URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Pixelfed installation URL is invalid')
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    const isLoopbackHttp = url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(hostname)
    if (
        (url.protocol !== 'https:' && !isLoopbackHttp) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.search.length > 0 ||
        url.hash.length > 0 ||
        (url.pathname !== '/' && url.pathname !== '') ||
        isBlockedHostname(hostname)
    ) {
        throw new TypeError(
            'Pixelfed installation URL must be a public HTTPS origin without credentials'
        )
    }
    return url.origin
}

export function isPixelfedInstanceUrl(value: string): boolean {
    try {
        normalizePixelfedInstanceUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Pixelfed personal access token is an opaque Bearer value. Only outer
 * whitespace is trimmed; inner whitespace or control characters are rejected.
 */
export function normalizePixelfedAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > PIXELFED_MAX_ACCESS_TOKEN_LENGTH ||
        hasWhitespaceOrControl(accessToken)
    ) {
        throw new TypeError('Pixelfed access token is invalid')
    }
    return accessToken
}

export function isPixelfedAccessToken(value: string): boolean {
    try {
        normalizePixelfedAccessToken(value)
        return true
    } catch {
        return false
    }
}
