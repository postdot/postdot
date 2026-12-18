import { MICROPUB_MAX_ACCESS_TOKEN_LENGTH, MICROPUB_MAX_ENDPOINT_URL_LENGTH } from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

function hasControlCharacter(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}

function hasWhitespaceOrControl(value: string): boolean {
    return hasControlCharacter(value) || /\s/u.test(value)
}

/**
 * Normalize a Micropub endpoint URL: HTTPS is required except for loopback
 * HTTP used by local development. Trailing slashes are stripped so callers
 * can append `?q=config`; an endpoint path below the origin, such as
 * `/micropub`, is preserved. Embedded credentials, query strings and
 * fragments are rejected. Callers still route requests through Postdot's
 * outbound fetcher, which governs private destinations.
 */
export function normalizeMicropubEndpointUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > MICROPUB_MAX_ENDPOINT_URL_LENGTH) {
        throw new TypeError('Micropub endpoint URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Micropub endpoint URL is invalid')
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (
        hostname.length === 0 ||
        (url.protocol !== 'https:' &&
            !(url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(hostname))) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw new TypeError('Micropub endpoint URL must be an HTTPS address without credentials')
    }
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}`
}

export function isMicropubEndpointUrl(value: string): boolean {
    try {
        normalizeMicropubEndpointUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Micropub access token is a single opaque Bearer value. Only outer
 * whitespace is trimmed; inner whitespace or control characters are rejected
 * so the value stays a single header value.
 */
export function normalizeMicropubAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > MICROPUB_MAX_ACCESS_TOKEN_LENGTH ||
        hasWhitespaceOrControl(accessToken)
    ) {
        throw new TypeError('Micropub access token is invalid')
    }
    return accessToken
}

export function isMicropubAccessToken(value: string): boolean {
    try {
        normalizeMicropubAccessToken(value)
        return true
    } catch {
        return false
    }
}
