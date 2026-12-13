import {
    WORDPRESS_MAX_APPLICATION_PASSWORD_LENGTH,
    WORDPRESS_MAX_SITE_URL_LENGTH,
    WORDPRESS_MAX_USERNAME_LENGTH,
} from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

function hasControlCharacter(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}

/**
 * Normalize a WordPress site URL: HTTPS is required except for loopback HTTP
 * used by local development. Trailing slashes are stripped so callers can
 * append `/wp-json/...`; an optional installation path below the origin is
 * preserved. Embedded credentials, query strings and fragments are rejected.
 * Callers still route requests through Postdot's outbound fetcher, which
 * governs private destinations.
 */
export function normalizeWordPressSiteUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > WORDPRESS_MAX_SITE_URL_LENGTH) {
        throw new TypeError('WordPress site URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('WordPress site URL is invalid')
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
        throw new TypeError('WordPress site URL must be an HTTPS address without credentials')
    }
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}`
}

export function isWordPressSiteUrl(value: string): boolean {
    try {
        normalizeWordPressSiteUrl(value)
        return true
    } catch {
        return false
    }
}

export function normalizeWordPressUsername(value: string): string {
    const username = value.trim()
    if (
        username.length === 0 ||
        username.length > WORDPRESS_MAX_USERNAME_LENGTH ||
        username.includes(':') ||
        hasControlCharacter(username)
    ) {
        throw new TypeError('WordPress username is invalid')
    }
    return username
}

export function isWordPressUsername(value: string): boolean {
    try {
        normalizeWordPressUsername(value)
        return true
    } catch {
        return false
    }
}

/**
 * WordPress generates application passwords with spaces between groups
 * (`xxxx xxxx xxxx xxxx`); the REST API accepts them grouped or ungrouped,
 * so only outer whitespace is trimmed and the grouped form is preserved.
 */
export function normalizeWordPressApplicationPassword(value: string): string {
    const applicationPassword = value.trim()
    if (
        applicationPassword.length === 0 ||
        applicationPassword.length > WORDPRESS_MAX_APPLICATION_PASSWORD_LENGTH ||
        hasControlCharacter(applicationPassword)
    ) {
        throw new TypeError('WordPress application password is invalid')
    }
    return applicationPassword
}

export function isWordPressApplicationPassword(value: string): boolean {
    try {
        normalizeWordPressApplicationPassword(value)
        return true
    } catch {
        return false
    }
}

export function createWordPressBasicAuthorization(
    username: string,
    applicationPassword: string
): string {
    const credentials = `${normalizeWordPressUsername(username)}:${normalizeWordPressApplicationPassword(applicationPassword)}`
    return `Basic ${Buffer.from(credentials, 'utf8').toString('base64')}`
}

export interface WordPressCredentials {
    readonly username: string
    readonly applicationPassword: string
}

/**
 * Postdot stores one encrypted access token per publisher credential, so the
 * WordPress username and application password travel packed together as
 * JSON. The packed value is only ever stored encrypted at rest.
 */
export function packWordPressCredentials(username: string, applicationPassword: string): string {
    return JSON.stringify({
        username: normalizeWordPressUsername(username),
        applicationPassword: normalizeWordPressApplicationPassword(applicationPassword),
    })
}

export function parseWordPressCredentials(value: string): WordPressCredentials | null {
    try {
        const parsed = JSON.parse(value) as Record<string, unknown>
        if (typeof parsed.username !== 'string' || typeof parsed.applicationPassword !== 'string') {
            return null
        }
        return {
            username: normalizeWordPressUsername(parsed.username),
            applicationPassword: normalizeWordPressApplicationPassword(parsed.applicationPassword),
        }
    } catch {
        return null
    }
}
