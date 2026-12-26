import {
    MATRIX_MAX_ACCESS_TOKEN_LENGTH,
    MATRIX_MAX_HOMESERVER_URL_LENGTH,
    MATRIX_MAX_ROOM_ID_LENGTH,
    MATRIX_MAX_TRANSACTION_ID_LENGTH,
} from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

function hasWhitespaceOrControl(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x20 || code === 0x7f) return true
    }
    return /\s/u.test(value)
}

/**
 * Normalize a Matrix homeserver URL: HTTPS is required except for loopback HTTP
 * used by local development and tests. Trailing slashes are stripped so callers
 * can append `/_matrix/...`; an optional installation path below the origin is
 * preserved. Embedded credentials, query strings and fragments are rejected.
 * Callers still route requests through Postdot's outbound fetcher, which
 * governs private destinations.
 */
export function normalizeMatrixHomeserverUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > MATRIX_MAX_HOMESERVER_URL_LENGTH) {
        throw new TypeError('Matrix homeserver URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Matrix homeserver URL is invalid')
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
        throw new TypeError('Matrix homeserver URL must be an HTTPS address without credentials')
    }
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}`
}

export function isMatrixHomeserverUrl(value: string): boolean {
    try {
        normalizeMatrixHomeserverUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Matrix room ID is an internal ID such as `!opaque:matrix.org`: it starts
 * with `!` followed by a non-empty opaque part and carries no whitespace or
 * control characters. Room version 12 room IDs omit the `:server` suffix
 * entirely, so the server name is optional; when present it must be
 * non-empty. Human readable room names and aliases are rejected.
 */
export function normalizeMatrixRoomId(value: string): string {
    const roomId = value.trim()
    const separator = roomId.indexOf(':')
    if (
        roomId.length === 0 ||
        roomId.length > MATRIX_MAX_ROOM_ID_LENGTH ||
        hasWhitespaceOrControl(roomId) ||
        !roomId.startsWith('!') ||
        roomId.length <= 1 ||
        (separator !== -1 && (separator <= 1 || separator === roomId.length - 1))
    ) {
        throw new TypeError('Matrix room ID is invalid')
    }
    return roomId
}

export function isMatrixRoomId(value: string): boolean {
    try {
        normalizeMatrixRoomId(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Matrix access token is a single opaque value sent as a Bearer token.
 * Only outer whitespace is trimmed; inner whitespace or control characters
 * are rejected.
 */
export function normalizeMatrixAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > MATRIX_MAX_ACCESS_TOKEN_LENGTH ||
        hasWhitespaceOrControl(accessToken)
    ) {
        throw new TypeError('Matrix access token is invalid')
    }
    return accessToken
}

export function isMatrixAccessToken(value: string): boolean {
    try {
        normalizeMatrixAccessToken(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Matrix transaction ID deduplicates one send attempt. Callers may supply
 * a stable value per publication attempt; otherwise the publisher generates
 * one. Reject whitespace, control characters and slashes so the value stays
 * a single URL path segment.
 */
export function normalizeMatrixTransactionId(value: string): string {
    const transactionId = value.trim()
    if (
        transactionId.length === 0 ||
        transactionId.length > MATRIX_MAX_TRANSACTION_ID_LENGTH ||
        hasWhitespaceOrControl(transactionId) ||
        transactionId.includes('/')
    ) {
        throw new TypeError('Matrix transaction ID is invalid')
    }
    return transactionId
}

export function isMatrixTransactionId(value: string): boolean {
    try {
        normalizeMatrixTransactionId(value)
        return true
    } catch {
        return false
    }
}
