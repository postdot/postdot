/**
 * Notification encryption for mobile devices (ADR-115).
 *
 * Web Push style (RFC 8291 shape) on WebCrypto primitives: ephemeral
 * P-256 ECDH with the device public key, HKDF-SHA-256 bound to both public
 * keys, AES-256-GCM. The envelope is `v1.<ephemeral public key>.<iv>.
 * <ciphertext>` with every part base64url, so the mobile app (and the
 * native notification handlers) can decrypt without any server context.
 * The mobile implementation in `apps/mobile/src/lib/push-crypto.ts` must
 * stay byte-compatible; both sides test against the same envelope shape.
 */

export interface PushNotificationPlaintext {
    readonly title: string
    readonly body: string
    readonly url: string
    readonly severity: 'success' | 'warning' | 'error'
    readonly kind: string
    /** The face of the bot that speaks. */
    readonly face?: string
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

async function importReceiverPublicKey(publicKeyBase64Url: string): Promise<CryptoKey> {
    return crypto.subtle.importKey(
        'spki',
        decodeBase64Url(publicKeyBase64Url),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
    )
}

async function deriveMessageKey(
    sharedSecret: ArrayBuffer,
    ephemeralPublicKey: Uint8Array,
    receiverPublicKey: Uint8Array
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
    return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

/** Plaintext sizes notifications are padded up to, so length leaks little. */
export const pushPlaintextBuckets = [256, 512, 1024, 2048, 4096] as const

/**
 * Pads a JSON plaintext with trailing spaces (valid JSON whitespace) up to
 * the smallest bucket that fits its UTF-8 byte length: padding is counted
 * in bytes, not UTF-16 units, so multibyte text (Arabic, CJK, emoji) lands
 * on the same bucket boundaries. Readers parse the JSON and ignore the
 * padding. Throws when even the largest bucket is too small; the adapter
 * truncates title and body long before that.
 */
export function padPushPlaintext(json: string): string {
    const byteLength = new TextEncoder().encode(json).byteLength
    const bucket = pushPlaintextBuckets.find(size => size >= byteLength)
    if (bucket === undefined) throw new Error('push plaintext exceeds the largest bucket')
    return json + ' '.repeat(bucket - byteLength)
}

/**
 * One ciphertext cap for the adapter and the relay, in decoded envelope
 * bytes (GCM tag included). Derived from the tighter provider limit: APNs
 * caps the whole JSON payload at 4096 bytes; the envelope adds base64
 * expansion (4/3) plus about 145 bytes of keys, IV, separators and APNs
 * wrapper, so 2800 decoded bytes keeps every payload under both limits.
 */
export const maxPushCiphertextBytes = 2800

/** Truncates text to at most `maxBytes` UTF-8 bytes on a code-point boundary. */
export function truncateByBytes(text: string, maxBytes: number): string {
    if (maxBytes <= 0) return ''
    const encoder = new TextEncoder()
    let bytes = 0
    let result = ''
    for (const character of text) {
        const characterBytes = encoder.encode(character).byteLength
        if (bytes + characterBytes > maxBytes) break
        bytes += characterBytes
        result += character
    }
    return result
}

/** Encrypts one notification plaintext to a device P-256 public key (SPKI, base64url). */
export async function encryptPushNotification(
    devicePublicKeyBase64Url: string,
    plaintext: PushNotificationPlaintext
): Promise<string> {
    const receiverPublicKeyBytes = decodeBase64Url(devicePublicKeyBase64Url)
    const receiverKey = await importReceiverPublicKey(devicePublicKeyBase64Url)
    const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
        'deriveBits',
    ])
    const ephemeralPublicKey = new Uint8Array(
        await crypto.subtle.exportKey('spki', ephemeral.publicKey)
    )
    const sharedSecret = await crypto.subtle.deriveBits(
        { name: 'ECDH', public: receiverKey },
        ephemeral.privateKey,
        256
    )
    const key = await deriveMessageKey(sharedSecret, ephemeralPublicKey, receiverPublicKeyBytes)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: iv },
        key,
        new TextEncoder().encode(padPushPlaintext(JSON.stringify(plaintext)))
    )
    return [
        'v1',
        encodeBase64Url(ephemeralPublicKey),
        encodeBase64Url(iv),
        encodeBase64Url(new Uint8Array(ciphertext)),
    ].join('.')
}
