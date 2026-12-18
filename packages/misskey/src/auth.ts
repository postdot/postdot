import { MISSKEY_MAX_ACCESS_TOKEN_LENGTH, MISSKEY_MAX_SITE_URL_LENGTH } from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

function hasWhitespaceOrControl(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x20 || code === 0x7f) return true
    }
    return /\s/u.test(value)
}

/**
 * Normalize a Misskey server URL to its origin: HTTPS is required except for
 * loopback HTTP used by local development. Trailing slashes are stripped so
 * callers can append `/api/...`. Embedded credentials, query strings,
 * fragments and non-root paths are rejected. Callers still route requests
 * through Postdot's outbound fetcher, which governs private destinations.
 */
export function normalizeMisskeySiteUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > MISSKEY_MAX_SITE_URL_LENGTH) {
        throw new TypeError('Misskey server URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Misskey server URL is invalid')
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (
        (url.protocol !== 'https:' &&
            !(url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(hostname))) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.search.length > 0 ||
        url.hash.length > 0 ||
        (url.pathname !== '/' && url.pathname !== '')
    ) {
        throw new TypeError('Misskey server URL must be an HTTPS origin without credentials')
    }
    return url.origin
}

export function isMisskeySiteUrl(value: string): boolean {
    try {
        normalizeMisskeySiteUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Misskey access token is a single opaque value sent in the JSON body as
 * `i`. Only outer whitespace is trimmed; inner whitespace or control
 * characters are rejected.
 */
export function normalizeMisskeyAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > MISSKEY_MAX_ACCESS_TOKEN_LENGTH ||
        hasWhitespaceOrControl(accessToken)
    ) {
        throw new TypeError('Misskey access token is invalid')
    }
    return accessToken
}

export function isMisskeyAccessToken(value: string): boolean {
    try {
        normalizeMisskeyAccessToken(value)
        return true
    } catch {
        return false
    }
}
