import {
    DISCOURSE_MAX_API_KEY_LENGTH,
    DISCOURSE_MAX_API_USERNAME_LENGTH,
    DISCOURSE_MAX_SITE_URL_LENGTH,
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
 * Normalize a Discourse site URL: HTTPS is required except for loopback HTTP
 * used by local development. Trailing slashes are stripped so callers can
 * append `/posts.json`; an optional installation path below the origin is
 * preserved. Embedded credentials, query strings and fragments are rejected.
 * Callers still route requests through Postdot's outbound fetcher, which
 * governs private destinations.
 */
export function normalizeDiscourseSiteUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > DISCOURSE_MAX_SITE_URL_LENGTH) {
        throw new TypeError('Discourse site URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Discourse site URL is invalid')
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
        throw new TypeError('Discourse site URL must be an HTTPS address without credentials')
    }
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}`
}

export function isDiscourseSiteUrl(value: string): boolean {
    try {
        normalizeDiscourseSiteUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Discourse API username is the account name sent in the `Api-Username`
 * header, for example `system` or a dedicated bot user. Only outer
 * whitespace is trimmed; inner whitespace or control characters are rejected
 * so the value stays a single header value.
 */
export function normalizeDiscourseApiUsername(value: string): string {
    const apiUsername = value.trim()
    if (
        apiUsername.length === 0 ||
        apiUsername.length > DISCOURSE_MAX_API_USERNAME_LENGTH ||
        hasWhitespaceOrControl(apiUsername)
    ) {
        throw new TypeError('Discourse API username is invalid')
    }
    return apiUsername
}

export function isDiscourseApiUsername(value: string): boolean {
    try {
        normalizeDiscourseApiUsername(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Discourse API key is a single opaque value sent in the `Api-Key` header.
 * Only outer whitespace is trimmed; inner whitespace or control characters
 * are rejected.
 */
export function normalizeDiscourseApiKey(value: string): string {
    const apiKey = value.trim()
    if (
        apiKey.length === 0 ||
        apiKey.length > DISCOURSE_MAX_API_KEY_LENGTH ||
        hasWhitespaceOrControl(apiKey)
    ) {
        throw new TypeError('Discourse API key is invalid')
    }
    return apiKey
}

export function isDiscourseApiKey(value: string): boolean {
    try {
        normalizeDiscourseApiKey(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Discourse category ID is a positive safe integer. Callers may pass a
 * number or a decimal string copied from the forum category URL.
 */
export function normalizeDiscourseCategoryId(value: number | string): number {
    if (typeof value === 'number') {
        if (!Number.isSafeInteger(value) || value <= 0) {
            throw new TypeError('Discourse category ID is invalid')
        }
        return value
    }
    const trimmed = value.trim()
    if (!/^\d+$/u.test(trimmed)) {
        throw new TypeError('Discourse category ID is invalid')
    }
    const parsed = Number(trimmed)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new TypeError('Discourse category ID is invalid')
    }
    return parsed
}

export function isDiscourseCategoryId(value: number | string): boolean {
    try {
        normalizeDiscourseCategoryId(value)
        return true
    } catch {
        return false
    }
}

export interface DiscourseCredentials {
    readonly apiUsername: string
    readonly apiKey: string
    readonly categoryId: number | null
}

/**
 * Postdot stores one encrypted access token per publisher credential, so the
 * Discourse API username, API key and optional category ID travel packed
 * together as JSON. The packed value is only ever stored encrypted at rest.
 */
export function packDiscourseCredentials(
    apiUsername: string,
    apiKey: string,
    categoryId?: number
): string {
    return JSON.stringify({
        apiUsername: normalizeDiscourseApiUsername(apiUsername),
        apiKey: normalizeDiscourseApiKey(apiKey),
        ...(categoryId === undefined
            ? {}
            : { categoryId: normalizeDiscourseCategoryId(categoryId) }),
    })
}

export function parseDiscourseCredentials(value: string): DiscourseCredentials | null {
    try {
        const parsed = JSON.parse(value) as Record<string, unknown>
        if (typeof parsed.apiUsername !== 'string' || typeof parsed.apiKey !== 'string') {
            return null
        }
        let categoryId: number | null = null
        if (parsed.categoryId !== undefined) {
            categoryId = normalizeDiscourseCategoryId(parsed.categoryId as number | string)
        }
        return {
            apiUsername: normalizeDiscourseApiUsername(parsed.apiUsername),
            apiKey: normalizeDiscourseApiKey(parsed.apiKey),
            categoryId,
        }
    } catch {
        return null
    }
}
