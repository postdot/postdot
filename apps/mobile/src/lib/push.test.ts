import { describe, expect, it } from 'bun:test'

import {
    clearPendingTarget,
    ensurePushDeviceKeys,
    erasePushDeviceAfterSessionExpiry,
    flushPendingPushDeregistration,
    handlePushNotification,
    handlePushTokenRefresh,
    isPushRegistrationEnabled,
    keepPushRegistered,
    parsePushDeepLink,
    validatePushRoute,
    peekPendingTarget,
    pendingTargetStorageKey,
    PENDING_TARGET_TTL_MS,
    privateScalarFromStoredKeys,
    pendingPushDeregistrationKey,
    pushDeviceIdStorageKey,
    pushDeviceKeysStorageKey,
    registerPushDeviceWithServer,
    removePushDeviceOnSignOut,
    resolvePendingTarget,
    resolvePushRoute,
    storePendingTarget,
    syncPushRegistrationAfterSignIn,
    takePendingTarget,
    unconfiguredPushTokenProvider,
    type PushRoute,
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

    it('takes its keys from the phone, whose JavaScript cannot make any', async () => {
        const made = await generatePushDeviceKeys()
        const bridge: NativePushBridge = {
            generateDeviceKeys: async () => made,
            storeDeviceKeys: async () => undefined,
            getPushToken: async () => null,
            eraseDeviceKeys: async () => undefined,
        }
        const { subtle } = globalThis.crypto
        Object.defineProperty(globalThis.crypto, 'subtle', { configurable: true, value: undefined })
        try {
            expect(await ensurePushDeviceKeys(memoryStorage(), bridge)).toEqual(made)
        } finally {
            Object.defineProperty(globalThis.crypto, 'subtle', {
                configurable: true,
                value: subtle,
            })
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
            resolvePushRoute('https://example.test/dashboard/projects/project-1/posts/post-42')
        ).toEqual({
            name: 'post',
            projectId: 'project-1',
            postId: 'post-42',
        })
        expect(
            resolvePushRoute('https://example.test/dashboard/channels?project=project-1#channel-7')
        ).toEqual({
            name: 'channels',
            projectId: 'project-1',
            channelId: 'channel-7',
        })
        expect(resolvePushRoute('https://example.test/dashboard/channels#channel-7')).toEqual({
            name: 'channels',
            projectId: null,
            channelId: 'channel-7',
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

describe('deep link validation', () => {
    const publication: PushRoute = {
        name: 'publication',
        projectId: 'project-1',
        publicationId: 'publication-1',
    }

    it('accepts web, app-scheme and bare publication links', () => {
        expect(
            parsePushDeepLink(
                'https://example.test/dashboard/projects/project-1/publications/publication-1'
            )
        ).toEqual(publication)
        expect(
            parsePushDeepLink('postdot:///dashboard/projects/project-1/publications/publication-1')
        ).toEqual(publication)
        expect(
            parsePushDeepLink('postdot://dashboard/projects/project-1/publications/publication-1')
        ).toEqual(publication)
        expect(
            parsePushDeepLink('/dashboard/projects/project-1/publications/publication-1')
        ).toEqual(publication)
        expect(
            parsePushDeepLink(
                'https://example.test/dashboard/projects/project-1/publications/publication-1/?from=push#top'
            )
        ).toEqual(publication)
        expect(
            parsePushDeepLink('https://example.test/dashboard/preferences/notifications')
        ).toEqual({ name: 'notification-settings' })
        // The weekly digest lands on the performance page of its project.
        expect(
            parsePushDeepLink('https://example.test/dashboard/projects/project-1/performance')
        ).toEqual({ name: 'performance', projectId: 'project-1' })
        expect(parsePushDeepLink('/dashboard/projects/project-1/performance')).toEqual({
            name: 'performance',
            projectId: 'project-1',
        })
        expect(validatePushRoute({ name: 'performance', projectId: 'project-1' })).toEqual({
            name: 'performance',
            projectId: 'project-1',
        })
        expect(validatePushRoute({ name: 'performance', projectId: 'a/b' })).toBeNull()
        expect(parsePushDeepLink('postdot:///')).toEqual({ name: 'queue' })
        expect(parsePushDeepLink('https://example.test/dashboard')).toEqual({ name: 'queue' })
    })

    it('opens the conversation of a bot at the line it said, and nothing malformed', () => {
        const line = (url: string) => parsePushDeepLink(url)
        const jo = { name: 'bot', botId: 'jo-1', lineId: 42 } as const
        expect(line('https://studio.test/dashboard/bots/jo-1?line=42')).toEqual(jo)
        expect(line('postdot:///dashboard/bots/jo-1?line=42')).toEqual(jo)
        expect(line('/dashboard/bots/jo-1')).toEqual({ ...jo, lineId: null })
        expect(line('/dashboard/bots/jo-1?line=-3')).toEqual({ ...jo, lineId: null })
        expect(line('/dashboard/bots/..%2Fkeys')).toBeNull()
        // It survives signing in, and only in its own shape.
        expect(validatePushRoute(JSON.parse(JSON.stringify(jo)))).toEqual(jo)
        expect(validatePushRoute({ name: 'bot', botId: 'a/b' })).toBeNull()
    })

    it('rejects unknown routes, schemes and malformed ids', () => {
        const rejected = [
            'https://example.test/somewhere/else',
            'https://example.test/dashboard/projects/project-1/settings',
            'https://example.test/dashboard/projects/project-1/performance/extra',
            'https://example.test/dashboard/projects/%2E%2E/performance',
            'https://example.test/dashboard/projects/project-1/publications/publication-1/extra',
            'https://example.test/dashboard/projects/project-1/publications/',
            'https://example.test/dashboard/projects//publications/publication-1',
            'https://example.test/dashboard/projects/project-1/publications/pub%2Fevil',
            'https://example.test/dashboard/projects/%2E%2E/publications/publication-1',
            'https://example.test/dashboard/projects/project 1/publications/publication-1',
            'javascript:alert(1)',
            'file:///dashboard/projects/project-1/publications/publication-1',
            'https://user:pass@example.test/dashboard/projects/project-1/publications/publication-1',
            'not a url',
            '',
            `https://example.test/dashboard/projects/${'p'.repeat(129)}/publications/publication-1`,
        ]
        for (const url of rejected) expect(parsePushDeepLink(url)).toBeNull()
    })
})

describe('pending deep-link target', () => {
    const route: PushRoute = {
        name: 'publication',
        projectId: 'project-1',
        publicationId: 'publication-1',
    }
    const now = 1_700_000_000_000

    it('keeps the target until taken, then it is gone', async () => {
        const storage = memoryStorage()
        await storePendingTarget(storage, route, now)
        await expect(peekPendingTarget(storage, now + 1000)).resolves.toEqual(route)
        // Peeking does not consume: sign-in may look before it decides.
        await expect(peekPendingTarget(storage, now + 2000)).resolves.toEqual(route)
        await expect(takePendingTarget(storage, now + 3000)).resolves.toEqual(route)
        await expect(peekPendingTarget(storage, now + 4000)).resolves.toBeNull()
        expect(storage.map.has(pendingTargetStorageKey)).toBe(false)
    })

    it('expires after the TTL and clears the stored entry', async () => {
        const storage = memoryStorage()
        await storePendingTarget(storage, route, now)
        await expect(peekPendingTarget(storage, now + PENDING_TARGET_TTL_MS - 1)).resolves.toEqual(
            route
        )
        await expect(peekPendingTarget(storage, now + PENDING_TARGET_TTL_MS)).resolves.toBeNull()
        expect(storage.map.has(pendingTargetStorageKey)).toBe(false)
    })

    it('drops malformed stored entries and never stores the default route', async () => {
        const storage = memoryStorage()
        await storage.setItem(pendingTargetStorageKey, 'not json')
        await expect(peekPendingTarget(storage, now)).resolves.toBeNull()
        await storage.setItem(
            pendingTargetStorageKey,
            JSON.stringify({
                v: 1,
                route: { name: 'publication', projectId: 'bad/../id', publicationId: 'pub-1' },
                expiresAt: now + PENDING_TARGET_TTL_MS,
            })
        )
        await expect(peekPendingTarget(storage, now)).resolves.toBeNull()
        await storePendingTarget(storage, { name: 'queue' }, now)
        expect(storage.map.has(pendingTargetStorageKey)).toBe(false)
        await storePendingTarget(storage, route, now)
        await clearPendingTarget(storage)
        await expect(peekPendingTarget(storage, now)).resolves.toBeNull()
    })

    it('opens visible projects and marks unseen projects unavailable', () => {
        const visible = new Set(['project-1'])
        expect(resolvePendingTarget(route, visible)).toEqual({ status: 'open', route })
        expect(resolvePendingTarget(route, new Set(['project-2']))).toEqual({
            status: 'unavailable',
            route,
        })
        expect(resolvePendingTarget(null, visible)).toEqual({ status: 'none' })
        expect(resolvePendingTarget({ name: 'notification-settings' }, new Set())).toEqual({
            status: 'open',
            route: { name: 'notification-settings' },
        })
        const performance: PushRoute = { name: 'performance', projectId: 'project-1' }
        expect(resolvePendingTarget(performance, visible)).toEqual({
            status: 'open',
            route: performance,
        })
        expect(resolvePendingTarget(performance, new Set(['project-2']))).toEqual({
            status: 'unavailable',
            route: performance,
        })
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

it('the permission is asked once, though its window brings the app back to the front', async () => {
    let asked = 0
    let registered = 0
    let comeBack = () => {}
    const stop = keepPushRegistered({
        ask: async () => {
            asked += 1
            comeBack()
        },
        register: async () => {
            registered += 1
        },
        onForeground: listener => {
            comeBack = listener
            return () => {
                comeBack = () => {}
            }
        },
    })
    for (let visit = 0; visit < 3; visit += 1) comeBack()
    await Bun.sleep(5)
    expect([asked, registered]).toEqual([1, 4])
    stop()
    comeBack()
    await Bun.sleep(5)
    expect(registered).toBe(4)
})
