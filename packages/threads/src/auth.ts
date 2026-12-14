import {
    THREADS_MAX_ACCESS_TOKEN_LENGTH,
    THREADS_MAX_MEDIA_URL_LENGTH,
    type ThreadsReplyControl,
} from './contract'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

/**
 * A Threads access token is a single opaque bearer value. Only outer
 * whitespace is trimmed; inner whitespace or control characters and overlong
 * values are rejected so the value stays one header value.
 */
export function normalizeThreadsAccessToken(value: string): string {
    const accessToken = value.trim()
    if (
        accessToken.length === 0 ||
        accessToken.length > THREADS_MAX_ACCESS_TOKEN_LENGTH ||
        !/^[\x21-\x7e]+$/u.test(accessToken)
    ) {
        throw new TypeError('Threads access token is invalid')
    }
    return accessToken
}

export function isThreadsAccessToken(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length > 0 &&
        value.length <= THREADS_MAX_ACCESS_TOKEN_LENGTH &&
        /^[\x21-\x7e]+$/u.test(value)
    )
}

/** A Threads user ID is a decimal identifier without a leading zero. */
export function normalizeThreadsUserId(value: string): string {
    const userId = value.trim()
    if (!/^[1-9]\d{0,63}$/u.test(userId)) {
        throw new TypeError('Threads user ID is invalid')
    }
    return userId
}

export function isThreadsUserId(value: unknown): value is string {
    return typeof value === 'string' && /^[1-9]\d{0,63}$/u.test(value)
}

const REPLY_CONTROLS = new Set<string>([
    'EVERYONE',
    'ACCOUNTS_YOU_FOLLOW',
    'MENTIONED_ONLY',
    'PARENT',
    'FOLLOWED_BY_AUTHOR',
])

export function normalizeThreadsReplyControl(value: string): ThreadsReplyControl {
    const replyControl = value.trim()
    if (!REPLY_CONTROLS.has(replyControl)) {
        throw new TypeError('Threads reply control is invalid')
    }
    return replyControl as ThreadsReplyControl
}

export function isThreadsReplyControl(value: unknown): value is ThreadsReplyControl {
    return typeof value === 'string' && REPLY_CONTROLS.has(value)
}

function containsUnsafeCharacter(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x20 || code === 0x7f) return true
        if (character.trim().length === 0) return true
    }
    return false
}

function isIpv4Literal(host: string): boolean {
    return /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host)
}

function isPrivateIpv4(host: string): boolean {
    const octets = host.split('.').map(part => Number(part))
    const first = octets[0]
    const second = octets[1]
    if (first === undefined || second === undefined) return true
    if (first === 0 || first === 10 || first === 127) return true
    if (first === 100 && second >= 64 && second <= 127) return true
    if (first === 169 && second === 254) return true
    if (first === 172 && second >= 16 && second <= 31) return true
    if (first === 192 && (second === 0 || second === 168)) return true
    if (first === 198 && (second === 18 || second === 19)) return true
    if (first >= 224) return true
    return false
}

function firstIpv6Group(address: string): number | null {
    const head = address.split('::')[0] ?? ''
    const group = head.split(':')[0] ?? ''
    if (group === '') return null
    const value = Number.parseInt(group, 16)
    return Number.isInteger(value) ? value : null
}

function isPrivateIpv6(host: string): boolean {
    const address = (
        host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
    ).toLowerCase()
    if (address === '::' || address === '::1') return true
    const first = firstIpv6Group(address)
    if (first === null) return true
    if ((first & 0xfe00) === 0xfc00) return true
    if ((first & 0xffc0) === 0xfe80) return true
    if ((first & 0xff00) === 0xff00) return true
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(address)
    if (mapped && isPrivateIpv4(mapped[1]!)) return true
    return false
}

/**
 * Literal loopback, private and reserved hosts are refused. DNS names are
 * not resolved here: callers route through Postdot's outbound fetcher and
 * mint these URLs from inspected Postdot-owned media.
 */
function isPublicHost(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/\.$/u, '')
    if (host === '') return false
    if (host === 'localhost' || host.endsWith('.localhost')) return false
    if (host.endsWith('.local') || host.endsWith('.internal')) return false
    if (host.startsWith('[')) return !isPrivateIpv6(host)
    if (isIpv4Literal(host)) return !isPrivateIpv4(host)
    return true
}

/**
 * A Threads media URL must be a public HTTPS address without embedded
 * credentials or a fragment. Signed query strings stay intact. This package
 * never dereferences the URL; Threads fetches the media itself.
 */
export function normalizeThreadsMediaUrl(value: string): string {
    const exact = value.trim()
    if (
        exact.length === 0 ||
        exact !== value ||
        exact.length > THREADS_MAX_MEDIA_URL_LENGTH ||
        containsUnsafeCharacter(exact)
    ) {
        throw new TypeError('Threads media URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Threads media URL is invalid')
    }
    if (
        url.protocol !== 'https:' ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.hash.length > 0 ||
        !isPublicHost(url.hostname)
    ) {
        throw new TypeError('Threads media URL must be a public HTTPS address')
    }
    return exact
}

export function isThreadsMediaUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false
    try {
        normalizeThreadsMediaUrl(value)
        return true
    } catch {
        return false
    }
}

/**
 * Normalize an OAuth redirect URI: HTTPS is required except for loopback
 * HTTP used by local development. Query strings and fragments are rejected
 * because the provider appends its own response parameters.
 */
export function normalizeThreadsRedirectUri(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || containsUnsafeCharacter(exact)) {
        throw new TypeError('Threads redirect URI is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Threads redirect URI is invalid')
    }
    const hostname = url.hostname.replace(/^\[|\]$/gu, '').toLowerCase()
    if (
        (url.protocol !== 'https:' &&
            !(url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(hostname))) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw new TypeError('Threads redirect URI must be an HTTPS address')
    }
    return exact
}

export function isThreadsRedirectUri(value: unknown): value is string {
    if (typeof value !== 'string') return false
    try {
        normalizeThreadsRedirectUri(value)
        return true
    } catch {
        return false
    }
}
