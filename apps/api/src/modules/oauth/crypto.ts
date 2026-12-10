import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}

function base64Url(bytes: Uint8Array): string {
    return Buffer.from(bytes).toString('base64url')
}

export function randomToken(byteLength = 32): string {
    return base64Url(randomBytes(byteLength))
}

/** PKCE S256 challenge for a code verifier (RFC 7636). */
export function pkceS256Challenge(verifier: string): string {
    return base64Url(createHash('sha256').update(verifier, 'ascii').digest())
}

const verifierPattern = /^[A-Za-z0-9\-._~]{43,128}$/u

export function isValidCodeVerifier(verifier: string): boolean {
    return verifierPattern.test(verifier)
}

export function hashesEqual(left: string, right: string): boolean {
    const a = Buffer.from(left, 'utf8')
    const b = Buffer.from(right, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
}

// cspell:disable-next-line
const userCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Eight unambiguous characters, displayed grouped as `XXXX-XXXX`. */
export function generateUserCode(): string {
    const bytes = randomBytes(8)
    let code = ''
    for (const byte of bytes) code += userCodeAlphabet[byte % userCodeAlphabet.length]
    return code
}

export function formatUserCode(code: string): string {
    return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code
}

export const oauthBrowserCookieName = 'postdot_oauth_request'

/**
 * Binds a pending authorization request to the browser that started it. The
 * cookie value is `requestId.hmac`: without the server secret a different
 * signed-in browser cannot approve a request it did not start, even when it
 * learns the request id (SPEC-023 security model).
 */
export function signBrowserBinding(requestId: string, secret: string): string {
    const signature = createHmac('sha256', secret).update(requestId, 'utf8').digest('base64url')
    return `${requestId}.${signature}`
}

export function verifyBrowserBinding(
    cookieValue: string | null,
    requestId: string,
    secret: string
): boolean {
    if (cookieValue === null || cookieValue.length === 0) return false
    const dot = cookieValue.indexOf('.')
    if (dot < 0) return false
    if (cookieValue.slice(0, dot) !== requestId) return false
    const expected = createHmac('sha256', secret).update(requestId, 'utf8').digest('base64url')
    const presented = cookieValue.slice(dot + 1)
    const a = Buffer.from(presented, 'utf8')
    const b = Buffer.from(expected, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
}

export function readCookieValue(header: string | null, name: string): string | null {
    if (header === null) return null
    for (const part of header.split(';')) {
        const trimmed = part.trim()
        const eq = trimmed.indexOf('=')
        if (eq > 0 && trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1)
    }
    return null
}

export const mcpDispatchHeader = 'x-postdot-mcp-dispatch'

/**
 * Marks an internal MCP dispatch so the REST guard can apply the grant's
 * resource scope. The value is an HMAC of the Bearer token, so an outside
 * caller cannot forge the marker for a token it does not hold the secret for.
 */
export function mcpDispatchMarker(token: string, secret: string): string {
    return createHmac('sha256', secret).update(token, 'utf8').digest('hex')
}

export function verifyMcpDispatchMarker(
    presented: string | null,
    token: string,
    secret: string
): boolean {
    if (presented === null || presented.length === 0) return false
    const expected = mcpDispatchMarker(token, secret)
    const a = Buffer.from(presented, 'utf8')
    const b = Buffer.from(expected, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
}

export function normalizeUserCode(value: string): string {
    return value.toUpperCase().replace(/[^A-Z0-9]/gu, '')
}
