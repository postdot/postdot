import {
    MEDIUM_MAX_ACCESS_TOKEN_LENGTH,
    MEDIUM_MAX_CANONICAL_URL_LENGTH,
    MEDIUM_MAX_ID_LENGTH,
} from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

function hasWhitespaceOrControl(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x20 || code === 0x7f) return true
    }
    return /\s/u.test(value)
}

function parseUrl(value: string): URL | null {
    try {
        return new URL(value)
    } catch {
        return null
    }
}

/**
 * A Medium integration token is a single opaque value sent in the
 * `Authorization: Bearer` header. Only outer whitespace is trimmed; inner
 * whitespace or control characters and overlong values are rejected.
 */
export function normalizeMediumAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > MEDIUM_MAX_ACCESS_TOKEN_LENGTH ||
        hasWhitespaceOrControl(accessToken)
    ) {
        throw new TypeError('Medium access token is invalid')
    }
    return accessToken
}

export function isMediumAccessToken(value: string): boolean {
    try {
        normalizeMediumAccessToken(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a Medium user or publication identifier: a single opaque value
 * without whitespace. Only outer whitespace is trimmed.
 */
export function normalizeMediumId(value: string): string {
    const id = value.trim()
    if (id.length === 0 || id.length > MEDIUM_MAX_ID_LENGTH || hasWhitespaceOrControl(id)) {
        throw new TypeError('Medium identifier is invalid')
    }
    return id
}

export function isMediumId(value: string): boolean {
    try {
        normalizeMediumId(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a Medium API base URL: HTTPS is required except for loopback
 * HTTP used by local development and tests. Trailing slashes are stripped
 * so callers can append `/me` and friends. Embedded credentials, query
 * strings and fragments are rejected.
 */
export function normalizeMediumApiBaseUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value) {
        throw new TypeError('Medium API base URL is invalid')
    }
    const url = parseUrl(exact)
    if (url === null) {
        throw new TypeError('Medium API base URL is invalid')
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (
        (url.protocol !== 'https:' &&
            !(url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(hostname))) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw new TypeError('Medium API base URL must use HTTPS without credentials')
    }
    return `${url.origin}${url.pathname.replace(/\/+$/u, '')}`
}

export function isMediumApiBaseUrl(value: string): boolean {
    try {
        normalizeMediumApiBaseUrl(value)
        return true
    } catch {
        return false
    }
}

function isPrivateOrLocalHostname(hostname: string): boolean {
    const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (host.length === 0 || host === 'localhost' || host.endsWith('.localhost')) return true
    if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home')) {
        return true
    }
    if (host === '::1' || host === '::') return true
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host)
    if (ipv4 !== null) {
        const first = Number(ipv4[1])
        const second = Number(ipv4[2])
        if (first === 0 || first === 10 || first === 127) return true
        if (first === 192 && second === 168) return true
        if (first === 172 && second >= 16 && second <= 31) return true
        if (first === 169 && second === 254) return true
        if (first === 100 && second >= 64 && second <= 127) return true
    }
    return false
}

/**
 * Normalize a canonical URL. Medium stores the address as the canonical
 * link for the post, so only absolute HTTP or HTTPS URLs without embedded
 * credentials and without private or local hostnames are accepted. The
 * parsed href is returned so the submitted value is the canonical form a
 * browser would send.
 */
export function normalizeMediumCanonicalUrl(value: string): string {
    const trimmed = value.trim()
    if (trimmed.length === 0 || trimmed.length > MEDIUM_MAX_CANONICAL_URL_LENGTH) {
        throw new TypeError('Medium canonical URL is invalid')
    }
    const url = parseUrl(trimmed)
    if (
        url === null ||
        (url.protocol !== 'https:' && url.protocol !== 'http:') ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.hostname.length === 0 ||
        isPrivateOrLocalHostname(url.hostname)
    ) {
        throw new TypeError('Medium canonical URL must be a public HTTP or HTTPS address')
    }
    return url.href
}

export function isMediumCanonicalUrl(value: string): boolean {
    try {
        normalizeMediumCanonicalUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a Medium post URL returned by the API to an HTTPS URL, or
 * return null when the value is not a plausible HTTPS link.
 */
export function normalizeMediumPostUrl(value: string): string | null {
    const url = parseUrl(value.trim())
    if (
        url === null ||
        url.protocol !== 'https:' ||
        url.username.length > 0 ||
        url.password.length > 0
    ) {
        return null
    }
    return url.href
}
