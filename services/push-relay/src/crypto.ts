/**
 * Encoding and signature helpers for the relay. Everything here runs on
 * WebCrypto, which Bun, workerd and browsers all provide. No secret leaves
 * this module except as a provider authorization header.
 */

export function encodeBase64Url(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function decodeBase64Url(text: string): Uint8Array<ArrayBuffer> {
    // A base64url length of 1 mod 4 can never decode to whole bytes.
    if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) {
        throw new Error('invalid base64url')
    }
    const padded = text.replaceAll('-', '+').replaceAll('_', '/')
    const withPadding = padded + '='.repeat((4 - (padded.length % 4)) % 4)
    const binary = atob(withPadding)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
    return bytes
}

export async function sha256Hex(data: Uint8Array<ArrayBuffer> | string): Promise<string> {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

/** The canonical string an installation signs: `timestamp.nonce.bodyHash`. */
export function signedMessage(timestamp: string, nonce: string, bodyHashHex: string): string {
    return `${timestamp}.${nonce}.${bodyHashHex}`
}

export async function verifyEd25519(
    publicKeyBase64Url: string,
    message: string,
    signatureBase64Url: string
): Promise<boolean> {
    try {
        const key = await crypto.subtle.importKey(
            'raw',
            decodeBase64Url(publicKeyBase64Url),
            { name: 'Ed25519' },
            false,
            ['verify']
        )
        return await crypto.subtle.verify(
            'Ed25519',
            key,
            decodeBase64Url(signatureBase64Url),
            new TextEncoder().encode(message)
        )
    } catch {
        return false
    }
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
    const body = pem
        .replaceAll('\\n', '\n')
        .split('\n')
        .filter(line => !line.startsWith('-----') && line.trim().length > 0)
        .join('')
    return decodeBase64Url(body.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''))
}

function jwtHeaderAndPayload(header: unknown, payload: unknown): string {
    const encode = (value: unknown) =>
        encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)))
    return `${encode(header)}.${encode(payload)}`
}

/** Mints an RS256 JWT (FCM service-account exchange) from a PEM private key. */
export async function signRs256Jwt(
    header: unknown,
    payload: unknown,
    privateKeyPem: string
): Promise<string> {
    const key = await crypto.subtle.importKey(
        'pkcs8',
        pemToDer(privateKeyPem),
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['sign']
    )
    const signingInput = jwtHeaderAndPayload(header, payload)
    const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        key,
        new TextEncoder().encode(signingInput)
    )
    return `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`
}

/**
 * Mints an ES256 JWT (APNs token auth) from a `.p8` PKCS#8 PEM key.
 * WebCrypto ECDSA signatures are already in JOSE `r || s` form.
 */
export async function signEs256Jwt(
    header: unknown,
    payload: unknown,
    privateKeyPem: string
): Promise<string> {
    const key = await crypto.subtle.importKey(
        'pkcs8',
        pemToDer(privateKeyPem),
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign']
    )
    const signingInput = jwtHeaderAndPayload(header, payload)
    const signature = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        new TextEncoder().encode(signingInput)
    )
    return `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`
}
