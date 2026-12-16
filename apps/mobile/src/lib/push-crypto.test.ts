import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
    decryptPushNotification,
    generatePushDeviceKeys,
    parseStoredPushDeviceKeys,
    type StoredPushDeviceKeys,
} from './push-crypto'

/**
 * Fixed vector produced by the server encryptor
 * (`apps/api/src/modules/notifications/push-crypto.ts`) for the keys and
 * plaintext below. If the envelope format changes, regenerate it there
 * and update both sides together (ADR-115).
 */
// cspell:ignore CAQYI ervf Usvnxf Dibv Lelio mgtg
const vectorKeys: StoredPushDeviceKeys = {
    publicKey:
        'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEabQ_ervf5TJnIHpEKasWAW7GK1OK1Aue5HHSv-1HGUsvnxfDibv41ebXRNUg02vOXuLelioNPqNc_qmwGdAVQg',
    privateKeyJwk:
        '{"crv":"P-256","d":"3YQiDqi-YQuBBuNpwucSLyn8bhj5JiXnBF9xynLtMFc","ext":true,"key_ops":["deriveBits"],"kty":"EC","x":"abQ_ervf5TJnIHpEKasWAW7GK1OK1Aue5HHSv-1HGUs","y":"L58Xw4m7-NXm10TVINNrzl7i3pYqDT6jXP6psBnQFUI"}',
}
const vectorEnvelope =
    'v1.MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEvmzm4XByLeZOhfu0RgDjl5iB5o8MTRSnZSzkH5v4Sxi1DMpCdYeYhkKfi0iu3gGUfJ6cyVJF998pU4F6qwYggA.LFbzPVtUj7mgtgKj.0syNZ6fhUS-SSYez3wLAxBRL9Rp62JTjCStLFk3EV0zOaZpkHWPGb_UPW12piGIw-ZJYMPAymUmEitx4H7d3AG3LIK7SMPmIPUcEdG3TeuiEoihi7jOb_BinkK8Cp8DpkqW3nUMYrdF2T7CjWRcUZCwWLBfAZVnbD_vPSOOfdUABxwCWJi1-NgeJXkkEWHi3RLeA1MOeNv3sGoDafrzzGPoaOAw6wPmjVuReYDM-yYcxCvDuZZrye1S_SjFEcwr5me5o3m1__XKqMYmVPX9-wCFWqp3Uqdt9wHBedsPEM_ofPo94ZmljSWBSzrM3k4u6SDa33Sv8JkMXX_Ol8JW5sKcFbbrVKKEQQ9YZ2GGvPWE'

describe('push notification decryption', () => {
    it('decrypts the shared server vector', async () => {
        await expect(decryptPushNotification(vectorKeys, vectorEnvelope)).resolves.toEqual({
            title: 'Publication failed',
            body: 'Release notes could not be delivered.',
            url: 'https://example.test/dashboard/projects/project-1/publications/publication-1',
            severity: 'error',
            kind: 'publication_failed',
        })
    })

    it('keeps the Swift SPKI prefix byte-identical to WebCrypto exports', async () => {
        // Canonical constant shared by the iOS extension and this suite:
        // 26-byte SPKI prefix (incl. BIT STRING header) + 65-byte point.
        const canonicalHex = readFileSync(
            join(import.meta.dir, '../../native/p256-spki-prefix.hex'),
            'utf8'
        ).trim()
        expect(canonicalHex).toHaveLength(52)
        const swift = readFileSync(
            join(import.meta.dir, '../../native/PostdotNotificationService.swift'),
            'utf8'
        )
        const marked = /p256-spki-prefix:start([\s\S]*?)p256-spki-prefix:end/.exec(swift)
        expect(marked).not.toBeNull()
        const swiftBytes = [...marked![1]!.matchAll(/0x([0-9A-Fa-f]{2})/g)].map(match =>
            Number.parseInt(match[1]!, 16)
        )
        const swiftHex = swiftBytes.map(byte => byte.toString(16).padStart(2, '0')).join('')
        expect(swiftHex).toBe(canonicalHex)
        const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
            'deriveBits',
        ])) as CryptoKeyPair
        const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
        expect(spki).toHaveLength(91)
        const exportedHex = Array.from(spki.slice(0, 26), byte =>
            byte.toString(16).padStart(2, '0')
        ).join('')
        expect(exportedHex).toBe(canonicalHex)
    })

    it('rejects tampered and malformed envelopes', async () => {
        const tampered = `${vectorEnvelope.slice(0, -2)}AA`
        await expect(decryptPushNotification(vectorKeys, tampered)).rejects.toThrow()
        await expect(decryptPushNotification(vectorKeys, 'v2.not.valid.here')).rejects.toThrow(
            'invalid push envelope'
        )
        await expect(decryptPushNotification(vectorKeys, 'garbage')).rejects.toThrow(
            'invalid push envelope'
        )
    })

    it('generates storable keys that round-trip through storage parsing', async () => {
        const keys = await generatePushDeviceKeys()
        // cspell:ignore CAQYI
        expect(keys.publicKey.startsWith('MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE')).toBe(true)
        expect(parseStoredPushDeviceKeys(JSON.stringify(keys))).toEqual(keys)
        expect(parseStoredPushDeviceKeys(null)).toBeNull()
        expect(parseStoredPushDeviceKeys('{"publicKey":1}')).toBeNull()
        expect(parseStoredPushDeviceKeys('not json')).toBeNull()
        await expect(decryptPushNotification(keys, vectorEnvelope)).rejects.toThrow()
    })
})
