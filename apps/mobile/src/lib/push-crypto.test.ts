import { describe, expect, it } from 'bun:test'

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
// cspell:ignore eobb OZAY Tusp
const vectorKeys: StoredPushDeviceKeys = {
    publicKey:
        'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEA1DAIsVur2dhskPxOYx9g_jISerbLyTNeqDgId99dI0Frjp8tlk239CewNgzELp6hts5kBhW4n9pdxO6ynbDJw',
    privateKeyJwk:
        '{"crv":"P-256","d":"YAF1wGKNuPl5wysLS-1mWnrq3DuxVj0DwHQbyOHIUyo","ext":true,"key_ops":["deriveBits"],"kty":"EC","x":"A1DAIsVur2dhskPxOYx9g_jISerbLyTNeqDgId99dI0","y":"Ba46fLZZNt_QnsDYMxC6eobbOZAYVuJ_aXcTusp2wyc"}',
}
const vectorEnvelope =
    'v1.MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEztTnNMDZ1EoZGzJR2MfXhSnmCopktP99aZKHPUoc1H_4Y6R29b-FUmWQ1EV0dihOsBOgRWZwbrgEjjqg6w-zSQ.yBqu2rOD_P5WnPOY.CGcaY4wTXMLb4TYP3jajWQWQjKZGu735AdLJdBmjfX2XqXEinNaoJCF9iqDtmirgCv9IIGODfTGcBhOEsUMO3_YM8aI-umX7qJurkUX9JZgF7tS7mfY24XuaiPKg9ZNcvEaqxqFTrg75dzs-Kc1a8E9z0tb_hK7KL_pbAQSuroEHmZV9tLFnHqvTvxZ-ehCsM9j7gV3U_G8kh23KvF-sMpJuB1yMMPYJu-tTHcpHCJe-avEBcCkjq4sbzQi9EDphFzqzNHcK8SHABqaP68NQeb1FliMR8j4FO4O1vVYmiu1h'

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
