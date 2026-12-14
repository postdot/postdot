import {
    LEMMY_MAX_ACCESS_TOKEN_LENGTH,
    LEMMY_MAX_COMMUNITY_NAME_LENGTH,
    LEMMY_MAX_SITE_URL_LENGTH,
    LEMMY_MAX_URL_LENGTH,
} from './contract'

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
 * Normalize a Lemmy installation URL: HTTPS is required except for loopback
 * HTTP used by local development. Trailing slashes are stripped so callers
 * can append `/api/v3/...`; an optional installation path below the origin
 * is preserved. Embedded credentials, query strings and fragments are
 * rejected. Callers still route requests through Postdot's outbound
 * fetcher, which governs private destinations.
 */
export function normalizeLemmySiteUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > LEMMY_MAX_SITE_URL_LENGTH) {
        throw new TypeError('Lemmy installation URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Lemmy installation URL is invalid')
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
        throw new TypeError('Lemmy installation URL must be an HTTPS address without credentials')
    }
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}`
}

export function isLemmySiteUrl(value: string): boolean {
    try {
        normalizeLemmySiteUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Lemmy access token is the JWT issued at login, sent as
 * `Authorization: Bearer <jwt>`. Only outer whitespace is trimmed; inner
 * whitespace or control characters are rejected so the value stays a
 * single header value.
 */
export function normalizeLemmyAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > LEMMY_MAX_ACCESS_TOKEN_LENGTH ||
        hasWhitespaceOrControl(accessToken)
    ) {
        throw new TypeError('Lemmy access token is invalid')
    }
    return accessToken
}

export function isLemmyAccessToken(value: string): boolean {
    try {
        normalizeLemmyAccessToken(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Lemmy community name is the local part of a community address such as
 * `technology` in `technology@lemmy.world`. Lemmy names use letters,
 * digits and underscores; the server resolves the exact form.
 */
export function normalizeLemmyCommunityName(value: string): string {
    const communityName = value.trim()
    if (
        communityName.length === 0 ||
        communityName.length > LEMMY_MAX_COMMUNITY_NAME_LENGTH ||
        !/^[a-zA-Z0-9_]+$/u.test(communityName)
    ) {
        throw new TypeError('Lemmy community name is invalid')
    }
    return communityName
}

export function isLemmyCommunityName(value: string): boolean {
    try {
        normalizeLemmyCommunityName(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Lemmy community ID is a positive safe integer, either as a number or
 * as the decimal string stored on a connection destination.
 */
export function normalizeLemmyCommunityId(value: number | string): number {
    if (typeof value === 'number') {
        if (!Number.isSafeInteger(value) || value <= 0) {
            throw new TypeError('Lemmy community ID is invalid')
        }
        return value
    }
    const trimmed = value.trim()
    if (!/^\d+$/u.test(trimmed)) {
        throw new TypeError('Lemmy community ID is invalid')
    }
    const parsed = Number(trimmed)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new TypeError('Lemmy community ID is invalid')
    }
    return parsed
}

export function isLemmyCommunityId(value: number | string): boolean {
    try {
        normalizeLemmyCommunityId(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize the optional link of a Lemmy link post. Only absolute HTTPS
 * addresses are accepted (HTTP only for loopback development hosts);
 * embedded credentials, whitespace and control characters are rejected so
 * the value is always safe to hand to the installation as a public link.
 */
export function normalizeLemmyPostUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > LEMMY_MAX_URL_LENGTH) {
        throw new TypeError('Lemmy post URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Lemmy post URL is invalid')
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (
        hostname.length === 0 ||
        (url.protocol !== 'https:' &&
            !(url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(hostname))) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        hasWhitespaceOrControl(exact)
    ) {
        throw new TypeError('Lemmy post URL must be an HTTPS address without credentials')
    }
    return url.href
}

export function isLemmyPostUrl(value: string): boolean {
    try {
        normalizeLemmyPostUrl(value)
        return true
    } catch {
        return false
    }
}
