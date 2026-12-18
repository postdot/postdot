import { describe, expect, it } from 'bun:test'

import type { InstallationPushIdentity } from '@postdot/db'

import { personalNotificationText } from '../messages'
import { decodeBase64Url, encodeBase64Url, type PushNotificationPlaintext } from '../push-crypto'
import type { PersonalChannelHttp, PushDeviceTarget } from './adapter'
import { createMobileChannelAdapter } from './mobile-adapter'

async function decryptForDevice(
    privateKey: CryptoKey,
    publicBytes: Uint8Array,
    envelope: string
): Promise<PushNotificationPlaintext> {
    const parts = envelope.split('.')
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
    const info = new Uint8Array(12 + ephemeralPublicKey.byteLength + publicBytes.byteLength)
    info.set(new TextEncoder().encode('PostdotPush1'), 0)
    info.set(ephemeralPublicKey, 12)
    info.set(publicBytes, 12 + ephemeralPublicKey.byteLength)
    const bits = await crypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info },
        baseKey,
        256
    )
    const key = await crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['decrypt'])
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ciphertext)
    return JSON.parse(new TextDecoder().decode(plaintext)) as PushNotificationPlaintext
}

interface Fixture {
    adapter: ReturnType<typeof createMobileChannelAdapter>
    http: PersonalChannelHttp
    readonly devices: PushDeviceTarget[]
    readonly deviceKeys: Map<string, { privateKey: CryptoKey; publicBytes: Uint8Array }>
    readonly calls: { url: string; body: string; headers: Record<string, string> }[]
    readonly invalidated: string[]
    readonly touched: string[]
    pushResponder: (body: Record<string, unknown>) => { status: number; body: string }
    registerStatus: number
}

async function createFixture(platforms: ('android' | 'ios')[] = ['android']): Promise<Fixture> {
    const identityPair = (await crypto.subtle.generateKey('Ed25519', true, [
        'sign',
        'verify',
    ])) as CryptoKeyPair
    const identity: InstallationPushIdentity = {
        installationId: '11111111-2222-4333-8444-555555555555',
        publicKey: encodeBase64Url(
            new Uint8Array(await crypto.subtle.exportKey('raw', identityPair.publicKey))
        ),
        privateKey: encodeBase64Url(
            new Uint8Array(await crypto.subtle.exportKey('pkcs8', identityPair.privateKey))
        ),
    }
    const fixture: Fixture = {
        adapter: undefined as never,
        http: undefined as never,
        devices: [],
        deviceKeys: new Map(),
        calls: [],
        invalidated: [],
        touched: [],
        pushResponder: () => ({
            status: 200,
            body: JSON.stringify({ ok: true, messageId: 'm-1' }),
        }),
        registerStatus: 200,
    }
    for (const [index, platform] of platforms.entries()) {
        const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
            'deriveBits',
        ])
        const publicBytes = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
        const deviceId = `device-${index + 1}`
        fixture.devices.push({
            deviceId,
            platform,
            deviceToken: `token-${index + 1}`,
            publicKey: encodeBase64Url(publicBytes),
        })
        fixture.deviceKeys.set(deviceId, { privateKey: pair.privateKey, publicBytes })
    }
    const http: PersonalChannelHttp = {
        async postText() {
            throw new Error('mobile adapter must post JSON')
        },
        async postJson(input) {
            fixture.calls.push({ url: input.url, body: input.body, headers: { ...input.headers } })
            if (input.url.endsWith('/v1/installations')) {
                return { status: fixture.registerStatus, body: '{}', message: null }
            }
            const parsed = JSON.parse(input.body) as Record<string, unknown>
            const outcome = fixture.pushResponder(parsed)
            return { status: outcome.status, body: outcome.body, message: null }
        },
    }
    fixture.adapter = createMobileChannelAdapter({
        relayUrl: 'https://relay.example.test',
        getIdentity: async () => identity,
    })
    fixture.http = http
    return fixture
}

const message = {
    title: 'Publication failed',
    body: 'Release notes could not be delivered.',
    url: 'https://example.test/dashboard/projects/p1/publications/pub1',
    severity: 'error' as const,
    kind: 'publication_failed',
}

function sendInput(fixture: Fixture) {
    return {
        configuration: {},
        secret: null,
        message,
        resolveEmail: async () => null,
        http: fixture.http,
        resolvePushDevices: async () => fixture.devices,
        invalidatePushDevice: async (deviceId: string) => {
            fixture.invalidated.push(deviceId)
        },
        touchPushDevice: async (deviceId: string) => {
            fixture.touched.push(deviceId)
        },
    }
}

describe('mobile channel adapter', () => {
    it('registers the installation, then sends ciphertext the device can decrypt', async () => {
        const fixture = await createFixture(['android', 'ios'])
        const outcome = await fixture.adapter.send(sendInput(fixture))
        expect(outcome.type).toBe('published')
        expect(fixture.calls.map(call => call.url)).toEqual([
            'https://relay.example.test/v1/installations',
            'https://relay.example.test/v1/push',
            'https://relay.example.test/v1/push',
        ])
        for (const call of fixture.calls) {
            expect(call.headers['x-postdot-signature']).toBeDefined()
            expect(call.headers['x-postdot-installation']).toBe(
                '11111111-2222-4333-8444-555555555555'
            )
        }
        const pushes = fixture.calls.filter(call => call.url.endsWith('/v1/push'))
        for (const [index, push] of pushes.entries()) {
            const parsed = JSON.parse(push.body) as Record<string, unknown>
            expect(parsed.token).toBe(`token-${index + 1}`)
            expect(parsed.collapseId).toBe('publication_failed:pub1')
            expect(String(parsed.ciphertext)).not.toContain('Publication failed')
            const deviceId = `device-${index + 1}`
            const keys = fixture.deviceKeys.get(deviceId)!
            const decrypted = await decryptForDevice(
                keys.privateKey,
                keys.publicBytes,
                String(parsed.ciphertext)
            )
            expect(decrypted).toEqual({
                title: message.title,
                body: message.body,
                url: message.url,
                severity: 'error',
                kind: 'publication_failed',
            })
        }
        expect(fixture.touched).toEqual(['device-1', 'device-2'])
        expect(fixture.invalidated).toEqual([])
    })

    it('pushes a client decision with its localized line and kind', async () => {
        const fixture = await createFixture(['android'])
        const decision = personalNotificationText({
            locale: 'ar',
            kind: 'client_review_decided',
            postTitle: 'صباح المرفأ',
            channelName: 'Bluesky',
            reviewer: 'كاميل رو',
            decision: 'changes_requested',
        })
        const outcome = await fixture.adapter.send({
            ...sendInput(fixture),
            message: {
                ...decision,
                url: 'https://example.test/dashboard/projects/p1/publications/pub1',
                severity: 'warning',
                kind: 'client_review_decided',
                lang: 'ar',
                dir: 'rtl',
            },
        })
        expect(outcome.type).toBe('published')
        const push = fixture.calls.find(call => call.url.endsWith('/v1/push'))!
        const parsed = JSON.parse(push.body) as Record<string, unknown>
        expect(parsed.collapseId).toBe('client_review_decided:pub1')
        const keys = fixture.deviceKeys.get('device-1')!
        const decrypted = await decryptForDevice(
            keys.privateKey,
            keys.publicBytes,
            String(parsed.ciphertext)
        )
        expect(decrypted).toEqual({
            title: decision.title,
            body: decision.body,
            url: 'https://example.test/dashboard/projects/p1/publications/pub1',
            severity: 'warning',
            kind: 'client_review_decided',
        })
    })

    it('deletes dead devices and still publishes through a live one', async () => {
        const fixture = await createFixture(['android', 'ios'])
        fixture.pushResponder = body =>
            body.token === 'token-1'
                ? { status: 410, body: JSON.stringify({ error: 'invalid_token' }) }
                : { status: 200, body: JSON.stringify({ ok: true }) }
        const outcome = await fixture.adapter.send(sendInput(fixture))
        expect(outcome.type).toBe('published')
        expect(fixture.invalidated).toEqual(['device-1'])
        expect(fixture.touched).toEqual(['device-2'])
    })

    it('fails permanently when every device is gone', async () => {
        const fixture = await createFixture(['android'])
        fixture.pushResponder = () => ({
            status: 410,
            body: JSON.stringify({ error: 'invalid_token' }),
        })
        const outcome = await fixture.adapter.send(sendInput(fixture))
        expect(outcome.type).toBe('permanent_failure')
        expect(fixture.invalidated).toEqual(['device-1'])
    })

    it('retries when the relay is unavailable', async () => {
        const fixture = await createFixture(['android'])
        fixture.pushResponder = () => ({
            status: 502,
            body: JSON.stringify({ error: 'provider_unavailable' }),
        })
        const outcome = await fixture.adapter.send(sendInput(fixture))
        expect(outcome.type).toBe('retryable_failure')
    })

    it('fails permanently without devices', async () => {
        const fixture = await createFixture([])
        const outcome = await fixture.adapter.send(sendInput(fixture))
        expect(outcome.type).toBe('permanent_failure')
        expect(fixture.calls).toHaveLength(0)
    })

    it('truncates multibyte titles by bytes and keeps them able to decrypt', async () => {
        const fixture = await createFixture(['android'])
        const outcome = await fixture.adapter.send({
            ...sendInput(fixture),
            message: {
                ...message,
                // Arabic: 2 UTF-8 bytes per character, 200 characters.
                title: '\u0633'.repeat(200),
                body: '\u3053'.repeat(400),
            },
        })
        expect(outcome.type).toBe('published')
        const push = fixture.calls.find(call => call.url.endsWith('/v1/push'))!
        const parsed = JSON.parse(push.body) as Record<string, unknown>
        const keys = fixture.deviceKeys.get('device-1')!
        const decrypted = await decryptForDevice(
            keys.privateKey,
            keys.publicBytes,
            String(parsed.ciphertext)
        )
        const encoder = new TextEncoder()
        expect(encoder.encode(decrypted.title).byteLength).toBeLessThanOrEqual(240)
        expect(encoder.encode(decrypted.body).byteLength).toBeLessThanOrEqual(900)
        expect(decrypted.title).toBe('\u0633'.repeat(120))
    })

    it('falls back to the event id for the collapse id, never the bare kind', async () => {
        const fixture = await createFixture(['android'])
        const outcome = await fixture.adapter.send({
            ...sendInput(fixture),
            message: {
                ...message,
                url: 'https://example.test/dashboard/projects/project-1',
                eventId: 'evt-42',
            },
        })
        expect(outcome.type).toBe('published')
        const push = fixture.calls.find(call => call.url.endsWith('/v1/push'))!
        const parsed = JSON.parse(push.body) as Record<string, unknown>
        expect(parsed.collapseId).toBe('publication_failed:evt-42')
    })

    it('re-registers and retries once after a 401 from the relay', async () => {
        const fixture = await createFixture(['android'])
        let pushes = 0
        fixture.pushResponder = () => {
            pushes += 1
            return pushes === 1
                ? { status: 401, body: JSON.stringify({ error: 'unauthorized' }) }
                : { status: 200, body: JSON.stringify({ ok: true }) }
        }
        const outcome = await fixture.adapter.send(sendInput(fixture))
        expect(outcome.type).toBe('published')
        expect(pushes).toBe(2)
        // Registration ran at the start and again after the 401 cleared it.
        expect(fixture.calls.filter(call => call.url.endsWith('/v1/installations'))).toHaveLength(2)
    })

    it('keeps delivering to other devices when one device is refused', async () => {
        const fixture = await createFixture(['android', 'ios'])
        fixture.pushResponder = body =>
            body.token === 'token-1'
                ? { status: 400, body: JSON.stringify({ error: 'provider_rejected' }) }
                : { status: 200, body: JSON.stringify({ ok: true }) }
        const outcome = await fixture.adapter.send(sendInput(fixture))
        expect(outcome.type).toBe('published')
        expect(fixture.calls.filter(call => call.url.endsWith('/v1/push'))).toHaveLength(2)
        expect(fixture.invalidated).toEqual([])
        expect(fixture.touched).toEqual(['device-2'])
    })

    it('truncates long titles and bodies before encrypting', async () => {
        const fixture = await createFixture(['android'])
        const outcome = await fixture.adapter.send({
            ...sendInput(fixture),
            message: {
                ...message,
                title: 't'.repeat(300),
                body: 'b'.repeat(900),
            },
        })
        expect(outcome.type).toBe('published')
        const push = fixture.calls.find(call => call.url.endsWith('/v1/push'))!
        const parsed = JSON.parse(push.body) as Record<string, unknown>
        const keys = fixture.deviceKeys.get('device-1')!
        const decrypted = await decryptForDevice(
            keys.privateKey,
            keys.publicBytes,
            String(parsed.ciphertext)
        )
        expect(new TextEncoder().encode(decrypted.title).byteLength).toBeLessThanOrEqual(240)
        expect(new TextEncoder().encode(decrypted.body).byteLength).toBeLessThanOrEqual(900)
        expect(decrypted.title).toBe('t'.repeat(240))
    })

    it('rotates the installation key with an old-key proof at the relay', async () => {
        const calls: { url: string; body: string; headers: Record<string, string> }[] = []
        const http: PersonalChannelHttp = {
            postText: async () => {
                throw new Error('unused')
            },
            postJson: async input => {
                calls.push({ url: input.url, body: input.body, headers: { ...input.headers } })
                return { status: 200, body: '{}', message: null }
            },
        }
        const rotate = createMobileChannelAdapter({
            relayUrl: 'https://relay.example.test',
            getIdentity: async () => {
                throw new Error('rotation does not read the current identity')
            },
            rotateInstallationIdentity: async register => {
                const pair = (await crypto.subtle.generateKey('Ed25519', true, [
                    'sign',
                    'verify',
                ])) as CryptoKeyPair
                const candidate = {
                    installationId: '11111111-2222-4333-8444-555555555555',
                    publicKey: encodeBase64Url(
                        new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
                    ),
                    privateKey: encodeBase64Url(
                        new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
                    ),
                }
                const accepted = await register({
                    identity: candidate,
                    signRotationProof: async message => `proof-for:${message}`,
                })
                if (!accepted) throw new Error('registrar refused')
                return candidate
            },
        })
        expect(await rotate.rotateInstallation(http)).toBe(true)
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe('https://relay.example.test/v1/installations')
        const proof = calls[0]!.headers['x-postdot-rotation-proof']!
        expect(proof.startsWith('proof-for:')).toBe(true)
        expect(proof.endsWith('.rotate')).toBe(true)
        const body = JSON.parse(calls[0]!.body) as { publicKey: string }
        expect(body.publicKey.length).toBeGreaterThan(40)
    })

    it('fails permanently when the relay holds a different installation key', async () => {
        const fixture = await createFixture(['android'])
        fixture.registerStatus = 409
        const outcome = await fixture.adapter.send(sendInput(fixture))
        expect(outcome.type).toBe('permanent_failure')
        expect(fixture.calls.map(call => call.url)).toEqual([
            'https://relay.example.test/v1/installations',
        ])
    })
})
