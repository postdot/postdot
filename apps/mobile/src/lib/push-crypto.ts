/**
 * Device-side half of the ADR-115 push envelope. The server encrypts with
 * an ephemeral P-256 key; this module generates the device key pair stored
 * in secure storage and decrypts envelopes in the foreground handler and
 * (through the native handlers in `apps/mobile/native`) while asleep.
 * Byte-compatible with `apps/api/src/modules/notifications/push-crypto.ts`:
 * both sides test against the same envelope shape.
 */

export interface PushNotificationPlaintext {
    readonly title: string
    readonly body: string
    readonly url: string
    readonly severity: 'success' | 'warning' | 'error'
    readonly kind: string
}

/** What secure storage keeps: the public key to register, private JWK to decrypt with. */
export interface StoredPushDeviceKeys {
    readonly publicKey: string
    readonly privateKeyJwk: string
}

const hkdfInfoLabel = 'PostdotPush1'

export function encodeBase64Url(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function decodeBase64Url(text: string): Uint8Array<ArrayBuffer> {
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

/** True when the runtime offers WebCrypto, which decryption needs. */
export function isPushCryptoAvailable(): boolean {
    return typeof globalThis.crypto?.subtle !== 'undefined'
}

export async function generatePushDeviceKeys(): Promise<StoredPushDeviceKeys> {
    if (!isPushCryptoAvailable()) throw new Error('push_crypto_unavailable')
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
        'deriveBits',
    ])) as CryptoKeyPair
    const publicKey = encodeBase64Url(
        new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
    )
    const privateKeyJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey))
    return { publicKey, privateKeyJwk }
}

export function parseStoredPushDeviceKeys(text: string | null): StoredPushDeviceKeys | null {
    if (text === null) return null
    try {
        const parsed = JSON.parse(text) as {
            readonly publicKey?: unknown
            readonly privateKeyJwk?: unknown
        }
        if (
            typeof parsed.publicKey !== 'string' ||
            parsed.publicKey.length === 0 ||
            typeof parsed.privateKeyJwk !== 'string' ||
            parsed.privateKeyJwk.length === 0
        ) {
            return null
        }
        return { publicKey: parsed.publicKey, privateKeyJwk: parsed.privateKeyJwk }
    } catch {
        return null
    }
}

async function deriveMessageKey(
    sharedSecret: ArrayBuffer,
    ephemeralPublicKey: Uint8Array,
    receiverPublicKey: Uint8Array,
    usages: ('encrypt' | 'decrypt')[]
): Promise<CryptoKey> {
    const baseKey = await crypto.subtle.importKey('raw', sharedSecret, { name: 'HKDF' }, false, [
        'deriveBits',
    ])
    const info = new Uint8Array(
        hkdfInfoLabel.length + ephemeralPublicKey.byteLength + receiverPublicKey.byteLength
    )
    info.set(new TextEncoder().encode(hkdfInfoLabel), 0)
    info.set(ephemeralPublicKey, hkdfInfoLabel.length)
    info.set(receiverPublicKey, hkdfInfoLabel.length + ephemeralPublicKey.byteLength)
    const bits = await crypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info },
        baseKey,
        256
    )
    return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, usages)
}

function parsePlaintext(value: unknown): PushNotificationPlaintext {
    if (typeof value !== 'object' || value === null) throw new Error('invalid push plaintext')
    const record = value as Record<string, unknown>
    const severity = record.severity
    if (
        typeof record.title !== 'string' ||
        typeof record.body !== 'string' ||
        typeof record.url !== 'string' ||
        (severity !== 'success' && severity !== 'warning' && severity !== 'error') ||
        typeof record.kind !== 'string'
    ) {
        throw new Error('invalid push plaintext')
    }
    return {
        title: record.title,
        body: record.body,
        url: record.url,
        severity,
        kind: record.kind,
    }
}

/** Decrypts one `v1.` envelope with the stored device keys. */
export async function decryptPushNotification(
    keys: StoredPushDeviceKeys,
    envelope: string
): Promise<PushNotificationPlaintext> {
    if (!isPushCryptoAvailable()) throw new Error('push_crypto_unavailable')
    const parts = envelope.split('.')
    if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('invalid push envelope')
    const ephemeralPublicKey = decodeBase64Url(parts[1]!)
    const iv = decodeBase64Url(parts[2]!)
    const ciphertext = decodeBase64Url(parts[3]!)
    const privateKey = await crypto.subtle.importKey(
        'jwk',
        JSON.parse(keys.privateKeyJwk) as JsonWebKey,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        ['deriveBits']
    )
    const ephemeralKey = await crypto.subtle.importKey(
        'spki',
        ephemeralPublicKey,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
    )
    const sharedSecret = await crypto.subtle.deriveBits(
        { name: 'ECDH', public: ephemeralKey },
        privateKey,
        256
    )
    const key = await deriveMessageKey(
        sharedSecret,
        ephemeralPublicKey,
        decodeBase64Url(keys.publicKey),
        ['decrypt']
    )
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext)
    return parsePlaintext(JSON.parse(new TextDecoder().decode(plaintext)) as unknown)
}
