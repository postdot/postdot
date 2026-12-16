import { describe, expect, it } from 'bun:test'

import { createNotificationDestinationSecretCipher } from './notification-destination-secret-crypto'
import { createPushDeviceStore } from './push-device-store'
import { closeTestDatabase, openTestDatabase } from './testing'

const publicKeyA = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEtest-a'
const publicKeyB = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEtest-b'

async function createFixture() {
    const database = (await openTestDatabase()).database
    let nextId = 0
    const createId = () => `generated-${++nextId}`
    await database.sql.exec(`
        insert into "user" (id, name, email, email_verified, created_at, updated_at) values
            ('owner', 'Owner', 'owner@example.test', 1, 1, 1),
            ('second', 'Second', 'second@example.test', 1, 1, 1)
    `)
    const cipher = createNotificationDestinationSecretCipher({
        keyId: 'push-test-v1',
        key: new Uint8Array(32).fill(9),
    })
    const store = createPushDeviceStore(database, {
        cipher,
        createId,
        now: () => 1_800_000_000_000,
    })
    const mobileConfig = (userId: string) =>
        database.sql
            .statement<{ readonly channel: string }, [string, string]>(
                'select channel from user_notification_channel_configs where user_id = ?1 and channel = ?2'
            )
            .get(userId, 'mobile')
    return { database, store, mobileConfig }
}

describe('push device store', () => {
    it('registers a device and creates the mobile channel config', async () => {
        const { database, store, mobileConfig } = await createFixture()
        try {
            const device = await store.registerDevice('owner', {
                platform: 'android',
                deviceToken: 'token-1',
                publicKey: publicKeyA,
            })
            expect(device.userId).toBe('owner')
            expect(device.platform).toBe('android')
            expect(await store.listDevices('owner')).toHaveLength(1)
            expect(await mobileConfig('owner')).not.toBeNull()
            expect(await store.hasDevices('owner')).toBe(true)
            expect(await store.hasDevices('second')).toBe(false)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('updates the same token in place on re-registration', async () => {
        const { database, store } = await createFixture()
        try {
            const first = await store.registerDevice('owner', {
                platform: 'android',
                deviceToken: 'token-1',
                publicKey: publicKeyA,
            })
            const second = await store.registerDevice('owner', {
                platform: 'android',
                deviceToken: 'token-1',
                publicKey: publicKeyB,
            })
            expect(second.id).toBe(first.id)
            expect(second.publicKey).toBe(publicKeyB)
            expect(await store.listDevices('owner')).toHaveLength(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('moves a token to the newest account and cleans the old config', async () => {
        const { database, store, mobileConfig } = await createFixture()
        try {
            await store.registerDevice('owner', {
                platform: 'ios',
                deviceToken: 'token-1',
                publicKey: publicKeyA,
            })
            await store.registerDevice('second', {
                platform: 'ios',
                deviceToken: 'token-1',
                publicKey: publicKeyA,
            })
            expect(await store.listDevices('owner')).toHaveLength(0)
            expect(await store.listDevices('second')).toHaveLength(1)
            expect(await mobileConfig('owner')).toBeNull()
            expect(await mobileConfig('second')).not.toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('removes only the owner device and drops the config at zero devices', async () => {
        const { database, store, mobileConfig } = await createFixture()
        try {
            const device = await store.registerDevice('owner', {
                platform: 'android',
                deviceToken: 'token-1',
                publicKey: publicKeyA,
            })
            expect(await store.removeDevice('second', device.id)).toBe(false)
            expect(await store.listDevices('owner')).toHaveLength(1)
            expect(await store.removeDevice('owner', device.id)).toBe(true)
            expect(await store.listDevices('owner')).toHaveLength(0)
            expect(await mobileConfig('owner')).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('deletes a device by id for invalid-token cleanup', async () => {
        const { database, store, mobileConfig } = await createFixture()
        try {
            const device = await store.registerDevice('owner', {
                platform: 'android',
                deviceToken: 'token-1',
                publicKey: publicKeyA,
            })
            expect(await store.deleteDevice(device.id)).toBe(true)
            expect(await store.deleteDevice(device.id)).toBe(false)
            expect(await mobileConfig('owner')).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps one stable installation identity across reads', async () => {
        const { database, store } = await createFixture()
        try {
            const first = await store.getOrCreateInstallationIdentity()
            const second = await store.getOrCreateInstallationIdentity()
            expect(second.installationId).toBe(first.installationId)
            expect(second.publicKey).toBe(first.publicKey)
            expect(second.privateKey.length).toBeGreaterThan(40)
            const reread = await store.getInstallationIdentity()
            expect(reread?.installationId).toBe(first.installationId)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('caps devices per user at ten, dropping the least recently seen', async () => {
        const { database } = await createFixture()
        try {
            let tick = 1_800_000_000_000
            const timed = createPushDeviceStore(database, {
                cipher: createNotificationDestinationSecretCipher({
                    keyId: 'push-test-v1',
                    key: new Uint8Array(32).fill(9),
                }),
                createId: (() => {
                    let n = 100
                    return () => `timed-${++n}`
                })(),
                now: () => tick,
            })
            for (let index = 1; index <= 11; index++) {
                tick += 1000
                await timed.registerDevice('owner', {
                    platform: 'android',
                    deviceToken: `token-${index}`,
                    publicKey: publicKeyA,
                })
            }
            const devices = await timed.listDevices('owner')
            expect(devices).toHaveLength(10)
            expect(devices.map(device => device.deviceToken)).not.toContain('token-1')
            expect(devices.map(device => device.deviceToken)).toContain('token-11')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rotates the installation key only when the registrar accepts', async () => {
        const { database, store } = await createFixture()
        try {
            const before = await store.getOrCreateInstallationIdentity()
            const seen: { publicKey: string; proofValid: boolean }[] = []
            const decode = (text: string) =>
                Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c =>
                    c.charCodeAt(0)
                )
            const rotated = await store.rotateInstallationIdentity(
                async ({ identity, signRotationProof }) => {
                    const proof = await signRotationProof('rotation-check')
                    const oldKey = await crypto.subtle.importKey(
                        'raw',
                        decode(before.publicKey),
                        { name: 'Ed25519' },
                        false,
                        ['verify']
                    )
                    const valid = await crypto.subtle.verify(
                        'Ed25519',
                        oldKey,
                        decode(proof),
                        new TextEncoder().encode('rotation-check')
                    )
                    seen.push({ publicKey: identity.publicKey, proofValid: valid })
                    return valid
                }
            )
            expect(rotated.installationId).toBe(before.installationId)
            expect(rotated.publicKey).not.toBe(before.publicKey)
            expect(seen).toEqual([{ publicKey: rotated.publicKey, proofValid: true }])
            const storedNow = await store.getInstallationIdentity()
            expect(storedNow?.publicKey).toBe(rotated.publicKey)

            // A refused rotation leaves the stored key untouched.
            await expect(store.rotateInstallationIdentity(async () => false)).rejects.toThrow(
                'refused the rotated push key'
            )
            expect((await store.getInstallationIdentity())?.publicKey).toBe(rotated.publicKey)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects invalid registration input', async () => {
        const { database, store } = await createFixture()
        try {
            await expect(
                store.registerDevice('owner', {
                    platform: 'web' as never,
                    deviceToken: 'token-1',
                    publicKey: publicKeyA,
                })
            ).rejects.toThrow('platform')
            await expect(
                store.registerDevice('owner', {
                    platform: 'ios',
                    deviceToken: '  ',
                    publicKey: publicKeyA,
                })
            ).rejects.toThrow()
            await expect(
                store.registerDevice('owner', {
                    platform: 'ios',
                    deviceToken: 'token-1',
                    publicKey: 'not base64url!',
                })
            ).rejects.toThrow('public key')
        } finally {
            await closeTestDatabase(database)
        }
    })
})
