import { describe, expect, it } from 'bun:test'

import {
    decodeBase64Url,
    encryptPushNotification,
    encodeBase64Url,
    type PushNotificationPlaintext,
} from './push-crypto'

/**
 * Independent decrypt implementing the ADR-115 envelope spec from scratch:
 * if this stops matching the encryptor, the format drifted and real devices
 * would fail to read alerts.
 */
async function decryptPushNotification(
    privateKey: CryptoKey,
    receiverPublicKeyBytes: Uint8Array,
    envelope: string
): Promise<PushNotificationPlaintext> {
    const parts = envelope.split('.')
    if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('bad envelope')
    const ephemeralPublicKey = decodeBase64Url(parts[1]!)
    const iv = decodeBase64Url(parts[2]!)
    const ciphertext = decodeBase64Url(parts[3]!)
    const ephemeralKey = await crypto.subtle.importKey(
        'spki',
        ephemeralPublicKey,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
    )
    const shared = await crypto.subtle.deriveBits(
        { name: 'ECDH', public: ephemeralKey },
        privateKey,
        256
    )
    const baseKey = await crypto.subtle.importKey('raw', shared, { name: 'HKDF' }, false, [
        'deriveBits',
    ])
    const info = new Uint8Array(
        12 + ephemeralPublicKey.byteLength + receiverPublicKeyBytes.byteLength
    )
    info.set(new TextEncoder().encode('PostdotPush1'), 0)
    info.set(ephemeralPublicKey, 12)
    info.set(receiverPublicKeyBytes, 12 + ephemeralPublicKey.byteLength)
    const bits = await crypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info },
        baseKey,
        256
    )
    const key = await crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['decrypt'])
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ciphertext)
    return JSON.parse(new TextDecoder().decode(plaintext)) as PushNotificationPlaintext
}

async function makeDeviceKeyPair(): Promise<{
    publicKey: string
    privateKey: CryptoKey
    publicBytes: Uint8Array
}> {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
        'deriveBits',
    ])
    const publicBytes = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
    return { publicKey: encodeBase64Url(publicBytes), privateKey: pair.privateKey, publicBytes }
}

describe('push notification encryption', () => {
    it('round-trips title, body, link, severity and kind', async () => {
        const device = await makeDeviceKeyPair()
        const plaintext: PushNotificationPlaintext = {
            title: 'Publication failed',
            body: 'Release notes could not be delivered.',
            url: 'https://example.test/dashboard/projects/p1/publications/pub1',
            severity: 'error',
            kind: 'publication_failed',
        }
        const envelope = await encryptPushNotification(device.publicKey, plaintext)
        expect(envelope.startsWith('v1.')).toBe(true)
        expect(envelope).not.toContain('Publication failed')
        const decrypted = await decryptPushNotification(
            device.privateKey,
            device.publicBytes,
            envelope
        )
        expect(decrypted).toEqual(plaintext)
    })

    it('rejects tampered ciphertext and wrong keys', async () => {
        const device = await makeDeviceKeyPair()
        const other = await makeDeviceKeyPair()
        const envelope = await encryptPushNotification(device.publicKey, {
            title: 'T',
            body: 'B',
            url: 'https://example.test/x',
            severity: 'warning',
            kind: 'manual_due',
        })
        const parts = envelope.split('.')
        const tampered = [...parts.slice(0, 3), `${parts[3]!.slice(0, -2)}AA`].join('.')
        await expect(
            decryptPushNotification(device.privateKey, device.publicBytes, tampered)
        ).rejects.toThrow()
        await expect(
            decryptPushNotification(other.privateKey, other.publicBytes, envelope)
        ).rejects.toThrow()
    })
})
