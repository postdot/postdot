import { DomainInvariantError, requireNonBlank, requireTimestamp } from '@postdot/core'

import type { DatabaseHandle } from './client'
import { defineTransaction } from './client'
import type { SecretCipher } from './encrypted-secret-crypto'

/**
 * Mobile push devices and the installation signing identity (ADR-115).
 *
 * A device row is one app install: platform, provider device token and the
 * P-256 public key the server encrypts notifications to. Registering a
 * device creates the user's `mobile` channel config row so the existing
 * personal-notification projection can create deliveries; removing the
 * last device removes that row again. The installation identity is the
 * Ed25519 key pair this server signs relay requests with. Its private key
 * is encrypted at rest like the other installation secrets and never
 * leaves the server.
 */

export type PushDevicePlatform = 'android' | 'ios'

export interface PushDevice {
    readonly id: string
    readonly userId: string
    readonly platform: PushDevicePlatform
    readonly deviceToken: string
    readonly publicKey: string
    readonly createdAt: number
    readonly updatedAt: number
    readonly lastSeenAt: number
}

export interface RegisterPushDeviceInput {
    readonly platform: PushDevicePlatform
    readonly deviceToken: string
    readonly publicKey: string
}

export interface InstallationPushIdentity {
    readonly installationId: string
    readonly publicKey: string
    /** PKCS#8 DER of the Ed25519 private key, base64url. Server-side only. */
    readonly privateKey: string
}

export interface PushDeviceStoreOptions {
    readonly cipher?: SecretCipher
    readonly createId?: () => string
    readonly now?: () => number
}

export const mobilePushChannelId = 'mobile'

/** Registered devices kept per user; the least recently seen are dropped. */
export const maxPushDevicesPerUser = 10
const identityRowId = 'installation'
const identityPurpose = ['installation-push-key', '1'] as const

interface DeviceRow {
    readonly id: string
    readonly userId: string
    readonly platform: string
    readonly deviceToken: string
    readonly publicKey: string
    readonly createdAt: number
    readonly updatedAt: number
    readonly lastSeenAt: number
}

interface IdentityRow {
    readonly installationId: string
    readonly publicKey: string
    readonly encryptionVersion: number
    readonly encryptionKeyId: string
    readonly ciphertext: Uint8Array
    readonly nonce: Uint8Array
}

function toDevice(row: DeviceRow): PushDevice {
    return {
        id: row.id,
        userId: row.userId,
        platform: row.platform as PushDevicePlatform,
        deviceToken: row.deviceToken,
        publicKey: row.publicKey,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        lastSeenAt: row.lastSeenAt,
    }
}

function decodeBase64Url(text: string): Uint8Array<ArrayBuffer> {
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

function encodeBase64Url(bytes: Uint8Array): string {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function createPushDeviceStore(
    database: DatabaseHandle,
    options: PushDeviceStoreOptions = {}
) {
    const sql = database.sql
    const cipher = options.cipher
    const createId = options.createId ?? (() => crypto.randomUUID())
    const now = options.now ?? Date.now

    const deviceColumns =
        'id, user_id as userId, platform, device_token as deviceToken, public_key as publicKey, created_at as createdAt, updated_at as updatedAt, last_seen_at as lastSeenAt'
    const loadByTokenStatement = sql.statement<DeviceRow, [string]>(
        `select ${deviceColumns} from user_push_devices where device_token = ?1`
    )
    const loadByIdStatement = sql.statement<DeviceRow, [string]>(
        `select ${deviceColumns} from user_push_devices where id = ?1`
    )
    const listByUserStatement = sql.statement<DeviceRow, [string]>(
        `select ${deviceColumns} from user_push_devices where user_id = ?1 order by created_at asc, id asc`
    )
    const insertDeviceStatement = sql.statement<
        void,
        [id: string, userId: string, platform: string, token: string, publicKey: string, ts: number]
    >(
        'insert into user_push_devices (id, user_id, platform, device_token, public_key, created_at, updated_at, last_seen_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)'
    )
    const updateDeviceStatement = sql.statement<
        void,
        [userId: string, platform: string, publicKey: string, ts: number, id: string]
    >(
        'update user_push_devices set user_id = ?1, platform = ?2, public_key = ?3, updated_at = ?4, last_seen_at = ?4 where id = ?5'
    )
    const deleteDeviceStatement = sql.statement<{ readonly changes: number }, [string]>(
        'delete from user_push_devices where id = ?1'
    )
    const deleteUserDeviceStatement = sql.statement<{ readonly changes: number }, [string, string]>(
        'delete from user_push_devices where id = ?1 and user_id = ?2'
    )
    const touchDeviceStatement = sql.statement<{ readonly changes: number }, [number, string]>(
        'update user_push_devices set last_seen_at = ?1, updated_at = ?1 where id = ?2'
    )
    const insertMobileConfigStatement = sql.statement<
        void,
        [id: string, userId: string, ts: number]
    >(
        `insert into user_notification_channel_configs (id, user_id, channel, configuration_json, created_at, updated_at)
         values (?1, ?2, '${mobilePushChannelId}', '{}', ?3, ?3)
         on conflict(user_id, channel) do nothing`
    )
    const clearMobileConfigWithoutDevicesStatement = sql.statement<
        { readonly changes: number },
        [string]
    >(
        `delete from user_notification_channel_configs
         where user_id = ?1 and channel = '${mobilePushChannelId}'
           and not exists (select 1 from user_push_devices where user_id = ?1)`
    )
    const loadIdentityStatement = sql.statement<IdentityRow, [string]>(
        `select installation_id as installationId, public_key as publicKey,
                encryption_version as encryptionVersion, encryption_key_id as encryptionKeyId,
                private_key_ciphertext as ciphertext, private_key_nonce as nonce
         from installation_push_identity where id = ?1`
    )
    const insertIdentityStatement = sql.statement<
        void,
        [
            id: string,
            installationId: string,
            publicKey: string,
            version: number,
            keyId: string,
            ciphertext: Uint8Array,
            nonce: Uint8Array,
            ts: number,
        ]
    >(
        `insert into installation_push_identity (id, installation_id, public_key, encryption_version, encryption_key_id, private_key_ciphertext, private_key_nonce, created_at, updated_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         on conflict(id) do nothing`
    )
    const updateIdentityStatement = sql.statement<
        void,
        [
            publicKey: string,
            version: number,
            keyId: string,
            ciphertext: Uint8Array,
            nonce: Uint8Array,
            ts: number,
            id: string,
        ]
    >(
        `update installation_push_identity
         set public_key = ?1, encryption_version = ?2, encryption_key_id = ?3,
             private_key_ciphertext = ?4, private_key_nonce = ?5, updated_at = ?6
         where id = ?7`
    )

    function requireCipher(): SecretCipher {
        if (cipher === undefined) {
            throw new DomainInvariantError(
                'invalid_input',
                'Push identity encryption is not configured on this installation'
            )
        }
        return cipher
    }

    async function clearMobileConfigWithoutDevices(userId: string): Promise<void> {
        await clearMobileConfigWithoutDevicesStatement.run(userId)
    }

    const registerTransaction = defineTransaction(
        database,
        async (userId: string, input: RegisterPushDeviceInput): Promise<PushDevice> => {
            const timestamp = requireTimestamp(now(), 'now')
            const existing = await loadByTokenStatement.get(input.deviceToken)
            let device: PushDevice
            if (existing === null) {
                const id = createId()
                await insertDeviceStatement.run(
                    id,
                    userId,
                    input.platform,
                    input.deviceToken,
                    input.publicKey,
                    timestamp
                )
                device = {
                    id,
                    userId,
                    platform: input.platform,
                    deviceToken: input.deviceToken,
                    publicKey: input.publicKey,
                    createdAt: timestamp,
                    updatedAt: timestamp,
                    lastSeenAt: timestamp,
                }
            } else {
                const previousUserId = existing.userId
                await updateDeviceStatement.run(
                    userId,
                    input.platform,
                    input.publicKey,
                    timestamp,
                    existing.id
                )
                device = {
                    ...toDevice(existing),
                    userId,
                    platform: input.platform,
                    publicKey: input.publicKey,
                    updatedAt: timestamp,
                    lastSeenAt: timestamp,
                }
                if (previousUserId !== userId) {
                    await clearMobileConfigWithoutDevices(previousUserId)
                }
            }
            await insertMobileConfigStatement.run(createId(), userId, timestamp)
            // Cap registrations per user: drop least recently seen devices
            // beyond the cap so an abandoned phone cannot accumulate rows.
            const owned = await listByUserStatement.all(userId)
            if (owned.length > maxPushDevicesPerUser) {
                const byStaleness = [...owned].sort(
                    (a, b) =>
                        a.updatedAt - b.updatedAt ||
                        a.createdAt - b.createdAt ||
                        (a.id < b.id ? -1 : 1)
                )
                for (const stale of byStaleness.slice(0, owned.length - maxPushDevicesPerUser)) {
                    await deleteDeviceStatement.run(stale.id)
                }
            }
            return device
        }
    )

    const removeTransaction = defineTransaction(
        database,
        async (userId: string, deviceId: string): Promise<boolean> => {
            const removed = await deleteUserDeviceStatement.run(deviceId, userId)
            if (removed.changes === 1) await clearMobileConfigWithoutDevices(userId)
            return removed.changes === 1
        }
    )

    const deleteByIdTransaction = defineTransaction(
        database,
        async (deviceId: string): Promise<boolean> => {
            const existing = await loadByIdStatement.get(deviceId)
            if (existing === null) return false
            const removed = await deleteDeviceStatement.run(deviceId)
            if (removed.changes === 1) await clearMobileConfigWithoutDevices(existing.userId)
            return removed.changes === 1
        }
    )

    async function readIdentity(): Promise<InstallationPushIdentity | null> {
        const row = await loadIdentityStatement.get(identityRowId)
        if (row === null) return null
        const plaintext = await requireCipher().decrypt(
            { recordId: identityRowId, purpose: [...identityPurpose] },
            {
                version: row.encryptionVersion as 1,
                keyId: row.encryptionKeyId,
                ciphertext: row.ciphertext,
                nonce: row.nonce,
            }
        )
        const parsed = JSON.parse(plaintext) as { readonly privateKey?: unknown }
        if (typeof parsed.privateKey !== 'string' || parsed.privateKey.length === 0) {
            throw new DomainInvariantError('invalid_input', 'Stored push identity is invalid')
        }
        return {
            installationId: row.installationId,
            publicKey: row.publicKey,
            privateKey: parsed.privateKey,
        }
    }

    return {
        async registerDevice(userId: string, input: RegisterPushDeviceInput): Promise<PushDevice> {
            const id = requireNonBlank(userId, 'userId')
            if (input.platform !== 'android' && input.platform !== 'ios') {
                throw new DomainInvariantError('invalid_input', 'push device platform is invalid')
            }
            const deviceToken = requireNonBlank(input.deviceToken, 'device token')
            if (deviceToken.length > 512) {
                throw new DomainInvariantError('invalid_input', 'push device token is too long')
            }
            const publicKey = requireNonBlank(input.publicKey, 'push device public key')
            if (publicKey.length > 256 || !/^[A-Za-z0-9_-]+$/.test(publicKey)) {
                throw new DomainInvariantError('invalid_input', 'push device public key is invalid')
            }
            return registerTransaction(id, { platform: input.platform, deviceToken, publicKey })
        },
        async listDevices(userId: string): Promise<readonly PushDevice[]> {
            const id = requireNonBlank(userId, 'userId')
            return (await listByUserStatement.all(id)).map(toDevice)
        },
        async hasDevices(userId: string): Promise<boolean> {
            const id = requireNonBlank(userId, 'userId')
            return (await listByUserStatement.all(id)).length > 0
        },
        async removeDevice(userId: string, deviceId: string): Promise<boolean> {
            return removeTransaction(
                requireNonBlank(userId, 'userId'),
                requireNonBlank(deviceId, 'deviceId')
            )
        },
        async deleteDevice(deviceId: string): Promise<boolean> {
            return deleteByIdTransaction(requireNonBlank(deviceId, 'deviceId'))
        },
        async touchDevice(deviceId: string): Promise<void> {
            await touchDeviceStatement.run(requireTimestamp(now(), 'now'), deviceId)
        },
        async getOrCreateInstallationIdentity(): Promise<InstallationPushIdentity> {
            const existing = await readIdentity()
            if (existing !== null) return existing
            const timestamp = requireTimestamp(now(), 'now')
            const keyPair = (await crypto.subtle.generateKey('Ed25519', true, [
                'sign',
                'verify',
            ])) as CryptoKeyPair
            const publicKey = encodeBase64Url(
                new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey))
            )
            const privateKey = encodeBase64Url(
                new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey))
            )
            const installationId = createId()
            const envelope = await requireCipher().encrypt(
                { recordId: identityRowId, purpose: [...identityPurpose] },
                JSON.stringify({ installationId, privateKey })
            )
            await insertIdentityStatement.run(
                identityRowId,
                installationId,
                publicKey,
                envelope.version,
                envelope.keyId,
                envelope.ciphertext,
                envelope.nonce,
                timestamp
            )
            // A concurrent creator may have won the insert; read back the row
            // that is actually stored so every caller signs with one key.
            const stored = await loadIdentityStatement.get(identityRowId)
            if (stored === null) {
                throw new DomainInvariantError('invalid_input', 'Push identity could not be stored')
            }
            if (stored.installationId === installationId) {
                return { installationId, publicKey, privateKey }
            }
            const winner = await readIdentity()
            if (winner === null) {
                throw new DomainInvariantError('invalid_input', 'Push identity could not be read')
            }
            return winner
        },
        /**
         * Rotates the installation signing key. The registrar receives the
         * candidate identity plus a proof signer holding the OLD private
         * key; it must register the candidate with the relay (which
         * verifies the proof against the stored old public key) and return
         * true. Only then is the candidate persisted, so the server never
         * strands itself with a key the relay rejects.
         */
        async rotateInstallationIdentity(
            registerWithRelay: (input: {
                readonly identity: InstallationPushIdentity
                readonly signRotationProof: (message: string) => Promise<string>
            }) => Promise<boolean>
        ): Promise<InstallationPushIdentity> {
            const current = await this.getOrCreateInstallationIdentity()
            const keyPair = (await crypto.subtle.generateKey('Ed25519', true, [
                'sign',
                'verify',
            ])) as CryptoKeyPair
            const candidate: InstallationPushIdentity = {
                installationId: current.installationId,
                publicKey: encodeBase64Url(
                    new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey))
                ),
                privateKey: encodeBase64Url(
                    new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey))
                ),
            }
            const oldPrivateKey = await crypto.subtle.importKey(
                'pkcs8',
                decodeBase64Url(current.privateKey),
                { name: 'Ed25519' },
                false,
                ['sign']
            )
            const signRotationProof = async (message: string): Promise<string> =>
                encodeBase64Url(
                    new Uint8Array(
                        await crypto.subtle.sign(
                            'Ed25519',
                            oldPrivateKey,
                            new TextEncoder().encode(message)
                        )
                    )
                )
            const accepted = await registerWithRelay({ identity: candidate, signRotationProof })
            if (!accepted) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'The push relay refused the rotated push key'
                )
            }
            const timestamp = requireTimestamp(now(), 'now')
            const envelope = await requireCipher().encrypt(
                { recordId: identityRowId, purpose: [...identityPurpose] },
                JSON.stringify({
                    installationId: candidate.installationId,
                    privateKey: candidate.privateKey,
                })
            )
            await updateIdentityStatement.run(
                candidate.publicKey,
                envelope.version,
                envelope.keyId,
                envelope.ciphertext,
                envelope.nonce,
                timestamp,
                identityRowId
            )
            return candidate
        },
        async getInstallationIdentity(): Promise<InstallationPushIdentity | null> {
            return readIdentity()
        },
    }
}

export type PushDeviceStore = ReturnType<typeof createPushDeviceStore>
