import { describe, expect, it } from 'bun:test'

import {
    ensurePushDeviceKeys,
    erasePushDeviceAfterSessionExpiry,
    flushPendingPushDeregistration,
    handlePushNotification,
    handlePushTokenRefresh,
    isPushRegistrationEnabled,
    privateScalarFromStoredKeys,
    pendingPushDeregistrationKey,
    pushDeviceIdStorageKey,
    pushDeviceKeysStorageKey,
    registerPushDeviceWithServer,
    removePushDeviceOnSignOut,
    resolvePushRoute,
    syncPushRegistrationAfterSignIn,
    unconfiguredPushTokenProvider,
    type RegisterPushDeviceRequest,
} from './push'
import {
    decryptPushNotification,
    generatePushDeviceKeys,
    type StoredPushDeviceKeys,
} from './push-crypto'
import {
    createNativePushTokenProvider,
    loadNativePushBridge,
    type NativePushBridge,
} from './push-native'
import type { KeyValueStorage } from './storage'

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & {
    readonly map: Map<string, string>
} {
    const map = new Map(Object.entries(initial))
    return {
        map,
        getItem: async key => map.get(key) ?? null,
        setItem: async (key, value) => {
            map.set(key, value)
        },
        removeItem: async key => {
            map.delete(key)
        },
    }
}

describe('push registration', () => {
    it('is disabled without the env switch', () => {
        expect(isPushRegistrationEnabled({})).toBe(false)
        expect(isPushRegistrationEnabled({ EXPO_PUBLIC_PUSH_ENABLED: 'true' })).toBe(true)
    })

    it('generates keys once in storage and registers the public key', async () => {
        const storage = memoryStorage()
        const registered: RegisterPushDeviceRequest[] = []
        const result = await registerPushDeviceWithServer({
            storage,
            getToken: async () => ({ token: 'device-token-1', platform: 'android' }),
            register: async input => {
                registered.push(input)
                return { id: 'device-1' }
            },
        })
        expect(result.status).toBe('registered')
        expect(registered).toHaveLength(1)
        expect(registered[0]!.deviceToken).toBe('device-token-1')
        expect(registered[0]!.publicKey.startsWith('MFkwEwYHKoZIzj0')).toBe(true)
        // Second registration reuses the stored keys.
        const again = await ensurePushDeviceKeys(storage)
        if (result.status === 'registered') {
            expect(again.publicKey).toBe(result.keys.publicKey)
        }
        expect(storage.map.has(pushDeviceKeysStorageKey)).toBe(true)
    })

    it('skips registration when no token provider is configured', async () => {
        const storage = memoryStorage()
        let registerCalls = 0
        const result = await registerPushDeviceWithServer({
            storage,
            getToken: unconfiguredPushTokenProvider,
            register: async () => {
                registerCalls += 1
            },
        })
        expect(result.status).toBe('skipped')
        expect(registerCalls).toBe(0)
    })

    it('re-registers the same keys after a token refresh', async () => {
        const storage = memoryStorage()
        const registered: RegisterPushDeviceRequest[] = []
        const register = async (input: RegisterPushDeviceRequest) => {
            registered.push(input)
            return { id: 'device-1' }
        }
        await registerPushDeviceWithServer({
            storage,
            getToken: async () => ({ token: 'token-old', platform: 'ios' }),
            register,
        })
        const refreshed = await handlePushTokenRefresh({
            storage,
            register,
            token: { token: 'token-new', platform: 'ios' },
        })
        expect(refreshed.status).toBe('registered')
        expect(registered.map(input => input.deviceToken)).toEqual(['token-old', 'token-new'])
        expect(registered[0]!.publicKey).toBe(registered[1]!.publicKey)
    })

    it('stores the server device id and mirrors keys to the native bridge', async () => {
        const storage = memoryStorage()
        const mirrored: { privateScalarBase64Url: string; publicSpkiBase64Url: string }[] = []
        const bridge: NativePushBridge = {
            storeDeviceKeys: async input => {
                mirrored.push(input)
            },
            getPushToken: async () => 'native-token',
            eraseDeviceKeys: async () => undefined,
        }
        const result = await registerPushDeviceWithServer({
            storage,
            bridge,
            getToken: async () => ({ token: 'device-token-1', platform: 'android' }),
            register: async () => ({ id: 'server-device-7' }),
        })
        expect(result.status).toBe('registered')
        expect(await storage.getItem(pushDeviceIdStorageKey)).toBe('server-device-7')
        expect(mirrored).toHaveLength(1)
        if (result.status === 'registered') {
            expect(mirrored[0]!.privateScalarBase64Url).toBe(
                privateScalarFromStoredKeys(result.keys)
            )
            expect(mirrored[0]!.publicSpkiBase64Url).toBe(result.keys.publicKey)
        }
    })

    it('sign-out deletes the server device and erases local keys', async () => {
        const storage = memoryStorage()
        let erased = 0
        const bridge: NativePushBridge = {
            storeDeviceKeys: async () => undefined,
            getPushToken: async () => null,
            eraseDeviceKeys: async () => {
                erased += 1
            },
        }
        await registerPushDeviceWithServer({
            storage,
            getToken: async () => ({ token: 'device-token-1', platform: 'ios' }),
            register: async () => ({ id: 'server-device-9' }),
        })
        const removedIds: string[] = []
        const outcome = await removePushDeviceOnSignOut({
            storage,
            bridge,
            remove: async deviceId => {
                removedIds.push(deviceId)
                return { ok: true }
            },
        })
        expect(outcome).toEqual({ removed: true })
        expect(removedIds).toEqual(['server-device-9'])
        expect(await storage.getItem(pushDeviceKeysStorageKey)).toBeNull()
        expect(await storage.getItem(pushDeviceIdStorageKey)).toBeNull()
        expect(erased).toBe(1)

        // A failing server delete still erases locally and never throws.
        await registerPushDeviceWithServer({
            storage,
            getToken: async () => ({ token: 'device-token-2', platform: 'ios' }),
            register: async () => ({ id: 'server-device-10' }),
        })
        const failed = await removePushDeviceOnSignOut({
            storage,
            remove: async () => {
                throw new Error('offline')
            },
        })
        expect(failed).toEqual({ removed: false })
        expect(await storage.getItem(pushDeviceKeysStorageKey)).toBeNull()
    })

    it('erases keys on forced expiry and deregisters on the next connection', async () => {
        const storage = memoryStorage()
        await registerPushDeviceWithServer({
            storage,
            getToken: async () => ({ token: 'device-token-1', platform: 'android' }),
            register: async () => ({ id: 'server-device-11' }),
        })
        await erasePushDeviceAfterSessionExpiry({ storage })
        expect(await storage.getItem(pushDeviceKeysStorageKey)).toBeNull()
        expect(await storage.getItem(pushDeviceIdStorageKey)).toBeNull()
        expect(await storage.getItem(pendingPushDeregistrationKey)).toBe('server-device-11')

        // The next sign-in sync flushes the queued deregistration first.
        const removed: string[] = []
        const synced = await syncPushRegistrationAfterSignIn({
            storage,
            enabled: true,
            getToken: async () => ({ token: 'device-token-2', platform: 'android' }),
            register: async () => ({ id: 'server-device-12' }),
            remove: async deviceId => {
                removed.push(deviceId)
                return { ok: true }
            },
        })
        expect(synced.status).toBe('registered')
        expect(removed).toEqual(['server-device-11'])
        expect(await storage.getItem(pendingPushDeregistrationKey)).toBeNull()
        expect(await storage.getItem(pushDeviceIdStorageKey)).toBe('server-device-12')

        // A failed flush keeps the pending id for the next connection.
        await storage.setItem(pendingPushDeregistrationKey, 'server-device-13')
        await expect(
            flushPendingPushDeregistration({
                storage,
                remove: async () => {
                    throw new Error('offline')
                },
            })
        ).rejects.toThrow('offline')
        expect(await storage.getItem(pendingPushDeregistrationKey)).toBe('server-device-13')
    })

    it('reads native tokens through the bridge provider', async () => {
        const bridge: NativePushBridge = {
            storeDeviceKeys: async () => undefined,
            getPushToken: async () => 'fcm-token-123',
            eraseDeviceKeys: async () => undefined,
        }
        await expect(createNativePushTokenProvider(bridge, 'android')()).resolves.toEqual({
            token: 'fcm-token-123',
            platform: 'android',
        })
        await expect(createNativePushTokenProvider(null, 'ios')()).resolves.toBeNull()
        expect(loadNativePushBridge(() => null)).toBeNull()
        expect(
            loadNativePushBridge(() => {
                throw new Error('no native module')
            })
        ).toBeNull()
    })

    it('never throws from the sign-in sync', async () => {
        const storage = memoryStorage()
        const skipped = await syncPushRegistrationAfterSignIn({
            storage,
            getToken: async () => ({ token: 't', platform: 'android' }),
            register: async () => ({}),
            enabled: false,
        })
        expect(skipped.status).toBe('skipped')
        const failed = await syncPushRegistrationAfterSignIn({
            storage,
            getToken: async () => {
                throw new Error('no token')
            },
            register: async () => ({}),
            enabled: true,
        })
        expect(failed.status).toBe('failed')
    })
})

describe('push routes and foreground handling', () => {
    it('maps notification URLs to in-app routes', () => {
        expect(
            resolvePushRoute(
                'https://example.test/dashboard/projects/project-1/publications/publication-1'
            )
        ).toEqual({
            name: 'publication',
            projectId: 'project-1',
            publicationId: 'publication-1',
        })
        expect(
            resolvePushRoute('https://example.test/dashboard/preferences/notifications')
        ).toEqual({ name: 'notification-settings' })
        expect(resolvePushRoute('https://example.test/somewhere/else')).toEqual({ name: 'queue' })
        expect(resolvePushRoute('not a url')).toEqual({ name: 'queue' })
    })

    it('decrypts, resolves and navigates for a foreground push', async () => {
        const keys: StoredPushDeviceKeys = await generatePushDeviceKeys()
        // Encrypt with the server-side spec via a WebCrypto mirror in-test:
        // reuse decrypt round-trip through handlePushNotification by
        // encrypting here with the same primitives the server uses.
        const envelope = await encryptForTest(keys.publicKey, {
            title: 'Approval requested',
            body: 'A publication is waiting for your approval.',
            url: 'https://example.test/dashboard/projects/project-9/publications/publication-9',
            severity: 'warning',
            kind: 'approval_waiting',
        })
        const navigated: unknown[] = []
        const handled = await handlePushNotification({
            keys,
            envelope,
            navigate: route => {
                navigated.push(route)
            },
        })
        expect(handled.notification.title).toBe('Approval requested')
        expect(handled.route).toEqual({
            name: 'publication',
            projectId: 'project-9',
            publicationId: 'publication-9',
        })
        expect(navigated).toEqual([handled.route])
        // Sanity: the module decryption routine agrees with the handler result.
        await expect(decryptPushNotification(keys, envelope)).resolves.toEqual(handled.notification)
    })
})

async function encryptForTest(
    devicePublicKeyBase64Url: string,
    plaintext: Record<string, string>
): Promise<string> {
    const decode = (text: string) => {
        const padded = text.replaceAll('-', '+').replaceAll('_', '/')
        const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return bytes
    }
    const encode = (bytes: Uint8Array) => {
        let binary = ''
        for (const byte of bytes) binary += String.fromCharCode(byte)
        return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    }
    const receiverBytes = decode(devicePublicKeyBase64Url)
    const receiverKey = await crypto.subtle.importKey(
        'spki',
        receiverBytes,
        {
            name: 'ECDH',
            namedCurve: 'P-256',
        },
        false,
        []
    )
    const ephemeral = (await crypto.subtle.generateKey(
        { name: 'ECDH', namedCurve: 'P-256' },
        true,
        ['deriveBits']
    )) as CryptoKeyPair
    const ephemeralPublic = new Uint8Array(
        await crypto.subtle.exportKey('spki', ephemeral.publicKey)
    )
    const shared = await crypto.subtle.deriveBits(
        { name: 'ECDH', public: receiverKey },
        ephemeral.privateKey,
        256
    )
    const baseKey = await crypto.subtle.importKey('raw', shared, { name: 'HKDF' }, false, [
        'deriveBits',
    ])
    const info = new Uint8Array(12 + ephemeralPublic.byteLength + receiverBytes.byteLength)
    info.set(new TextEncoder().encode('PostdotPush1'), 0)
    info.set(ephemeralPublic, 12)
    info.set(receiverBytes, 12 + ephemeralPublic.byteLength)
    const bits = await crypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info },
        baseKey,
        256
    )
    const key = await crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt'])
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        new TextEncoder().encode(JSON.stringify(plaintext))
    )
    return ['v1', encode(ephemeralPublic), encode(iv), encode(new Uint8Array(ciphertext))].join('.')
}
