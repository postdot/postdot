import {
    PINTEREST_MAX_ACCESS_TOKEN_LENGTH,
    PINTEREST_MAX_BOARD_ID_LENGTH,
    PINTEREST_MAX_IMAGE_URL_LENGTH,
    PINTEREST_MAX_LINK_LENGTH,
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
 * A Pinterest access token is a single opaque bearer value sent in the
 * `Authorization` header. Only outer whitespace is trimmed; inner whitespace
 * or control characters are rejected so the value stays a single header value.
 */
export function normalizePinterestAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > PINTEREST_MAX_ACCESS_TOKEN_LENGTH ||
        hasWhitespaceOrControl(accessToken)
    ) {
        throw new TypeError('Pinterest access token is invalid')
    }
    return accessToken
}

export function isPinterestAccessToken(value: string): boolean {
    try {
        normalizePinterestAccessToken(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Pinterest board ID is the opaque identifier from a board address or from
 * `GET /boards`. Only outer whitespace is trimmed; inner whitespace or
 * control characters are rejected.
 */
export function normalizePinterestBoardId(value: string): string {
    const boardId = value.trim()
    if (
        boardId.length === 0 ||
        boardId.length > PINTEREST_MAX_BOARD_ID_LENGTH ||
        !/^[A-Za-z0-9_-]+$/u.test(boardId)
    ) {
        throw new TypeError('Pinterest board ID is invalid')
    }
    return boardId
}

export function isPinterestBoardId(value: string): boolean {
    try {
        normalizePinterestBoardId(value)
        return true
    } catch {
        return false
    }
}

function normalizeHttpUrl(value: string, maxLength: number, label: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > maxLength) {
        throw new TypeError(`Pinterest ${label} is invalid`)
    }
    if (hasWhitespaceOrControl(exact)) {
        throw new TypeError(`Pinterest ${label} is invalid`)
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError(`Pinterest ${label} is invalid`)
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (
        hostname.length === 0 ||
        (url.protocol !== 'https:' &&
            !(url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(hostname))) ||
        url.username.length > 0 ||
        url.password.length > 0
    ) {
        throw new TypeError(`Pinterest ${label} must be an HTTPS address without credentials`)
    }
    return exact
}

/**
 * A pin destination link. HTTPS is required except for loopback HTTP used by
 * local development. Embedded credentials are rejected. The link is stored
 * by Pinterest as pin metadata; it is never fetched by this package.
 */
export function normalizePinterestLinkUrl(value: string): string {
    return normalizeHttpUrl(value, PINTEREST_MAX_LINK_LENGTH, 'link')
}

export function isPinterestLinkUrl(value: string): boolean {
    try {
        normalizePinterestLinkUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * A public image URL handed to Pinterest as a `media_source` URL, which
 * Pinterest fetches itself. Query strings are allowed because signed media
 * delivery URLs carry signatures. HTTPS is required except for loopback HTTP
 * used by local development, and embedded credentials are rejected.
 */
export function normalizePinterestImageUrl(value: string): string {
    return normalizeHttpUrl(value, PINTEREST_MAX_IMAGE_URL_LENGTH, 'image URL')
}

export function isPinterestImageUrl(value: string): boolean {
    try {
        normalizePinterestImageUrl(value)
        return true
    } catch {
        return false
    }
}

/** Scrub a secret value out of a provider error summary before it is shown. */
export function redactPinterestSecret(summary: string, secret: string): string {
    if (secret.length === 0) return summary
    return summary.split(secret).join('[redacted]')
}
