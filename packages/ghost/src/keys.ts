import { GHOST_MAX_SITE_URL_LENGTH, GHOST_TOKEN_TTL_SECONDS } from './contract'

const ghostAdminApiKeyPattern = /^([0-9a-f]{24}):([0-9a-f]{64})$/i

export interface GhostAdminApiKey {
    readonly id: string
    readonly secret: string
}

export function parseGhostAdminApiKey(value: string): GhostAdminApiKey {
    const trimmed = value.trim()
    const match = ghostAdminApiKeyPattern.exec(trimmed)
    if (match === null) {
        throw new TypeError('Ghost Admin API key must have the form {24 hex id}:{64 hex secret}')
    }
    return { id: match[1]!.toLowerCase(), secret: match[2]!.toLowerCase() }
}

export function normalizeGhostAdminApiKey(value: string): string {
    const parsed = parseGhostAdminApiKey(value)
    return `${parsed.id}:${parsed.secret}`
}

export function isGhostAdminApiKey(value: string): boolean {
    return ghostAdminApiKeyPattern.test(value.trim())
}

function bytesToBase64Url(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(hex.length / 2)
    for (let index = 0; index < bytes.length; index += 1) {
        bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
    }
    return bytes
}

function encodeJsonBase64Url(value: Readonly<Record<string, string | number>>): string {
    return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)))
}

/**
 * Sign a Ghost Admin API JWT with the Custom Integration secret using Web
 * Crypto. Ghost accepts tokens whose expiry is at most five minutes ahead,
 * so a 60 second TTL keeps clock skew headroom while staying fresh.
 */
export async function createGhostAdminToken(
    adminApiKey: string,
    nowMs: number = Date.now()
): Promise<string> {
    const { id, secret } = parseGhostAdminApiKey(adminApiKey)
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) {
        throw new TypeError('Ghost token time must be a non-negative safe integer')
    }
    const issuedAt = Math.floor(nowMs / 1000)
    const header = encodeJsonBase64Url({ alg: 'HS256', typ: 'JWT', kid: id })
    const payload = encodeJsonBase64Url({
        iat: issuedAt,
        exp: issuedAt + GHOST_TOKEN_TTL_SECONDS,
        aud: '/admin/',
    })
    const signingInput = `${header}.${payload}`
    const cryptoKey = await crypto.subtle.importKey(
        'raw',
        hexToBytes(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    )
    const signature = await crypto.subtle.sign(
        'HMAC',
        cryptoKey,
        new TextEncoder().encode(signingInput)
    )
    return `${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}`
}

/**
 * Normalize a Ghost site URL. HTTPS is required, except for loopback HTTP used
 * by local development: callers still route the request through Postdot's
 * outbound fetcher, which governs private destinations. Trailing slashes are
 * stripped so callers can append `/ghost/api/admin/...`; an optional
 * installation path below the origin is preserved.
 */
export function normalizeGhostSiteUrl(value: string): string {
    const exact = value.trim()
    if (exact.length === 0 || exact !== value || exact.length > GHOST_MAX_SITE_URL_LENGTH) {
        throw new TypeError('Ghost site URL is invalid')
    }
    let url: URL
    try {
        url = new URL(exact)
    } catch {
        throw new TypeError('Ghost site URL is invalid')
    }
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback)) ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw new TypeError('Ghost site URL must be an HTTPS address without credentials')
    }
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}`
}

export function isGhostSiteUrl(value: string): boolean {
    try {
        normalizeGhostSiteUrl(value)
        return true
    } catch {
        return false
    }
}
