import {
    REDDIT_MAX_ACCESS_TOKEN_LENGTH,
    REDDIT_MAX_CLIENT_SECRET_LENGTH,
    REDDIT_MAX_FLAIR_ID_LENGTH,
    REDDIT_MAX_SUBREDDIT_LENGTH,
    REDDIT_MAX_URL_LENGTH,
} from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])
const SUBREDDIT_NAME_PATTERN = /^[A-Za-z0-9_]{3,21}$/u
const FLAIR_ID_PATTERN = /^[A-Za-z0-9_-]+$/u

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
 * A Reddit OAuth access token is a single opaque value sent in the
 * `Authorization: Bearer` header. Only outer whitespace is trimmed; inner
 * whitespace or control characters and overlong values are rejected.
 */
export function normalizeRedditAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > REDDIT_MAX_ACCESS_TOKEN_LENGTH ||
        hasWhitespaceOrControl(accessToken)
    ) {
        throw new TypeError('Reddit access token is invalid')
    }
    return accessToken
}

export function isRedditAccessToken(value: string): boolean {
    try {
        normalizeRedditAccessToken(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a Reddit client secret for the OAuth token endpoint Basic
 * credentials. Only outer whitespace is trimmed; inner whitespace or
 * control characters are rejected.
 */
export function normalizeRedditClientSecret(value: string): string {
    const clientSecret = value.trim()
    if (
        clientSecret.length === 0 ||
        clientSecret.length > REDDIT_MAX_CLIENT_SECRET_LENGTH ||
        hasWhitespaceOrControl(clientSecret)
    ) {
        throw new TypeError('Reddit client secret is invalid')
    }
    return clientSecret
}

export function isRedditClientSecret(value: string): boolean {
    try {
        normalizeRedditClientSecret(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a subreddit name: an optional `r/` or `/r/` prefix and trailing
 * slashes are stripped, then the name must be 3 to 21 letters, digits, or
 * underscores. The case of the name is preserved.
 */
export function normalizeRedditSubreddit(value: string): string {
    const trimmed = value.trim()
    if (trimmed.length === 0 || trimmed.length > REDDIT_MAX_SUBREDDIT_LENGTH + 4) {
        throw new TypeError('Reddit subreddit is invalid')
    }
    const withoutPrefix = trimmed.replace(/^\/?r\//iu, '')
    const name = withoutPrefix.replace(/\/+$/u, '')
    if (!SUBREDDIT_NAME_PATTERN.test(name)) {
        throw new TypeError('Reddit subreddit is invalid')
    }
    return name
}

export function isRedditSubreddit(value: string): boolean {
    try {
        normalizeRedditSubreddit(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a flair ID: a single opaque identifier such as `t5_...` or a
 * hex identifier. Only outer whitespace is trimmed.
 */
export function normalizeRedditFlairId(value: string): string {
    const flairId = value.trim()
    if (
        flairId.length === 0 ||
        flairId.length > REDDIT_MAX_FLAIR_ID_LENGTH ||
        !FLAIR_ID_PATTERN.test(flairId)
    ) {
        throw new TypeError('Reddit flair ID is invalid')
    }
    return flairId
}

export function isRedditFlairId(value: string): boolean {
    try {
        normalizeRedditFlairId(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize an HTTPS API base URL for `oauth.reddit.com` (or the OAuth host
 * `www.reddit.com`): HTTPS is required except for loopback HTTP used by
 * local development and tests. Trailing slashes are stripped so callers can
 * append `/api/v1/me` and friends. Embedded credentials, query strings and
 * fragments are rejected.
 */
export function normalizeRedditApiBaseUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value) {
        throw new TypeError('Reddit API base URL is invalid')
    }
    const url = parseUrl(exact)
    if (url === null) {
        throw new TypeError('Reddit API base URL is invalid')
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
        throw new TypeError('Reddit API base URL must use HTTPS without credentials')
    }
    return `${url.origin}${url.pathname.replace(/\/+$/u, '')}`
}

export function isRedditApiBaseUrl(value: string): boolean {
    try {
        normalizeRedditApiBaseUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a link post URL. Reddit fetches the URL itself; Postdot never
 * fetches it, so any HTTP or HTTPS URL without embedded credentials is
 * acceptable. The parsed href is returned so the submitted value is the
 * canonical form a browser would send.
 */
export function normalizeRedditLinkUrl(value: string): string {
    const trimmed = value.trim()
    if (trimmed.length === 0 || trimmed.length > REDDIT_MAX_URL_LENGTH) {
        throw new TypeError('Reddit link URL is invalid')
    }
    const url = parseUrl(trimmed)
    if (
        url === null ||
        (url.protocol !== 'https:' && url.protocol !== 'http:') ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.hostname.length === 0
    ) {
        throw new TypeError('Reddit link URL must be an HTTP or HTTPS address')
    }
    return url.href
}

export function isRedditLinkUrl(value: string): boolean {
    try {
        normalizeRedditLinkUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a Reddit permanent link returned by the API to an HTTPS URL, or
 * return null when the value is not a plausible HTTPS link.
 */
export function normalizeRedditPermalink(value: string): string | null {
    const trimmed = value.trim()
    const url = parseUrl(trimmed)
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
