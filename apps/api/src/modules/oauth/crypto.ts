import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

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

export function normalizeUserCode(value: string): string {
    return value.toUpperCase().replace(/[^A-Z0-9]/gu, '')
}
