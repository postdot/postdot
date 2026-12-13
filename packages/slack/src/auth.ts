import { SLACK_MAX_BOT_TOKEN_LENGTH, SLACK_MAX_CHANNEL_ID_LENGTH } from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])
const SLACK_CHANNEL_ID_PATTERN = /^[CGD][A-Z0-9]{8,}$/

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
 * A Slack bot token is a Bot User OAuth Token (`xoxb-...`). Only outer
 * whitespace is trimmed; inner whitespace or control characters, a missing
 * `xoxb-` prefix, and overlong values are rejected.
 */
export function normalizeSlackBotToken(value: string): string {
    const botToken = value.trim()
    if (
        botToken.length === 0 ||
        botToken.length > SLACK_MAX_BOT_TOKEN_LENGTH ||
        hasWhitespaceOrControl(botToken) ||
        !botToken.startsWith('xoxb-') ||
        botToken.length <= 'xoxb-'.length
    ) {
        throw new TypeError('Slack bot token is invalid')
    }
    return botToken
}

export function isSlackBotToken(value: string): boolean {
    try {
        normalizeSlackBotToken(value)
        return true
    } catch {
        return false
    }
}

/**
 * A Slack channel ID starts with `C`, `G` or `D` followed by uppercase
 * letters and digits, for example `C0123456789`.
 */
export function normalizeSlackChannelId(value: string): string {
    const channelId = value.trim()
    if (
        channelId.length === 0 ||
        channelId.length > SLACK_MAX_CHANNEL_ID_LENGTH ||
        !SLACK_CHANNEL_ID_PATTERN.test(channelId)
    ) {
        throw new TypeError('Slack channel ID is invalid')
    }
    return channelId
}

export function isSlackChannelId(value: string): boolean {
    try {
        normalizeSlackChannelId(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a Slack API base URL: HTTPS is required except for loopback HTTP
 * used by local development and tests. Trailing slashes are stripped so
 * callers can append `/auth.test` and friends. Embedded credentials, query
 * strings and fragments are rejected.
 */
export function normalizeSlackApiBaseUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value) {
        throw new TypeError('Slack API base URL is invalid')
    }
    const url = parseUrl(exact)
    if (url === null) {
        throw new TypeError('Slack API base URL is invalid')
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
        throw new TypeError('Slack API base URL must use HTTPS without credentials')
    }
    return `${url.origin}${url.pathname.replace(/\/+$/u, '')}`
}

export function isSlackApiBaseUrl(value: string): boolean {
    try {
        normalizeSlackApiBaseUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize a Slack team URL (for example `https://myteam.slack.com/`) to its
 * origin so callers can build message permalinks. HTTPS is required except
 * for loopback HTTP used by local development and tests.
 */
export function normalizeSlackTeamUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value) {
        throw new TypeError('Slack team URL is invalid')
    }
    const url = parseUrl(exact)
    if (url === null) {
        throw new TypeError('Slack team URL is invalid')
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
        throw new TypeError('Slack team URL must be an HTTPS origin without credentials')
    }
    return url.origin
}

export function isSlackTeamUrl(value: string): boolean {
    try {
        normalizeSlackTeamUrl(value)
        return true
    } catch {
        return false
    }
}
