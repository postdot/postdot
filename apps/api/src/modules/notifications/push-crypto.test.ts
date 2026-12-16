import { describe, expect, it } from 'bun:test'

import {
    decodeBase64Url,
    encryptPushNotification,
    encodeBase64Url,
    padPushPlaintext,
    truncateByBytes,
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

// cspell:ignore CAQYI ervf Usvnxf Dibv Lelio mgtg
const sharedVectorKeys = {
    publicKey:
        'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEabQ_ervf5TJnIHpEKasWAW7GK1OK1Aue5HHSv-1HGUsvnxfDibv41ebXRNUg02vOXuLelioNPqNc_qmwGdAVQg',
    privateKeyJwk:
        '{"crv":"P-256","d":"3YQiDqi-YQuBBuNpwucSLyn8bhj5JiXnBF9xynLtMFc","ext":true,"key_ops":["deriveBits"],"kty":"EC","x":"abQ_ervf5TJnIHpEKasWAW7GK1OK1Aue5HHSv-1HGUs","y":"L58Xw4m7-NXm10TVINNrzl7i3pYqDT6jXP6psBnQFUI"}',
}
const sharedVectorEnvelope =
    'v1.MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEvmzm4XByLeZOhfu0RgDjl5iB5o8MTRSnZSzkH5v4Sxi1DMpCdYeYhkKfi0iu3gGUfJ6cyVJF998pU4F6qwYggA.LFbzPVtUj7mgtgKj.0syNZ6fhUS-SSYez3wLAxBRL9Rp62JTjCStLFk3EV0zOaZpkHWPGb_UPW12piGIw-ZJYMPAymUmEitx4H7d3AG3LIK7SMPmIPUcEdG3TeuiEoihi7jOb_BinkK8Cp8DpkqW3nUMYrdF2T7CjWRcUZCwWLBfAZVnbD_vPSOOfdUABxwCWJi1-NgeJXkkEWHi3RLeA1MOeNv3sGoDafrzzGPoaOAw6wPmjVuReYDM-yYcxCvDuZZrye1S_SjFEcwr5me5o3m1__XKqMYmVPX9-wCFWqp3Uqdt9wHBedsPEM_ofPo94ZmljSWBSzrM3k4u6SDa33Sv8JkMXX_Ol8JW5sKcFbbrVKKEQQ9YZ2GGvPWE'

describe('push notification encryption', () => {
    it('pads plaintext payloads to fixed buckets and rejects impossible base64url lengths', () => {
        const encoder = new TextEncoder()
        for (const [json, bucket] of [
            ['{}', 256],
            ['x'.repeat(300), 512],
            ['x'.repeat(2000), 2048],
        ] as const) {
            const padded = padPushPlaintext(json)
            expect(encoder.encode(padded).byteLength).toBe(bucket)
            expect(padded.startsWith(json)).toBe(true)
        }
        expect(() => padPushPlaintext('x'.repeat(5000))).toThrow('largest bucket')
        expect(() => decodeBase64Url('abcde')).toThrow('invalid base64url')
        // Multibyte text pads by UTF-8 bytes, not UTF-16 units: Arabic
        // (2 bytes), Japanese (3 bytes) and emoji (4 bytes) all land on
        // bucket boundaries in bytes even where UTF-16 length differs.
        for (const title of [
            '\u0633\u0644\u0627\u0645'.repeat(40),
            '\u3053\u3093\u306b\u3061\u306f'.repeat(30),
            '\u{1f600}'.repeat(40),
        ]) {
            const json = JSON.stringify({ title, body: 'x' })
            const jsonBytes = encoder.encode(json).byteLength
            const bucket = jsonBytes <= 256 ? 256 : 512
            const padded = padPushPlaintext(json)
            expect(encoder.encode(padded).byteLength).toBe(bucket)
            expect(JSON.parse(padded)).toEqual({ title, body: 'x' })
        }
        // Byte truncation never splits a code point.
        const emojiTitle = '\u{1f600}'.repeat(100)
        const truncated = truncateByBytes(emojiTitle, 241)
        expect(encoder.encode(truncated).byteLength).toBe(240)
        expect(Array.from(truncated)).toHaveLength(60)
    })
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

    it('decrypts the fixed mobile vector (padded plaintext)', async () => {
        const privateKey = await crypto.subtle.importKey(
            'jwk',
            JSON.parse(sharedVectorKeys.privateKeyJwk) as {
                readonly kty: 'EC'
                readonly crv: 'P-256'
                readonly x: string
                readonly y: string
                readonly d: string
            },
            { name: 'ECDH', namedCurve: 'P-256' },
            false,
            ['deriveBits']
        )
        const decrypted = await decryptPushNotification(
            privateKey,
            decodeBase64Url(sharedVectorKeys.publicKey),
            sharedVectorEnvelope
        )
        expect(decrypted).toEqual({
            title: 'Publication failed',
            body: 'Release notes could not be delivered.',
            url: 'https://example.test/dashboard/projects/project-1/publications/publication-1',
            severity: 'error',
            kind: 'publication_failed',
        })
    })
})
