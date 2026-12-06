import { randomBytes } from 'node:crypto'

import type { DatabaseHandle } from './client'
import type { SecretCipher } from './encrypted-secret-crypto'

export interface AssistantBrowserProfileKey {
    readonly userId: string
    readonly profileName: string
    /** 64-char hex identifier used as the archive filename and AES-GCM AAD. */
    readonly archiveId: string
    /** 64-char hex 256-bit DEK used by the sidecar to encrypt the profile archive. */
    readonly profileKey: string
    readonly createdAt: number
    readonly updatedAt: number
}

interface AssistantBrowserProfileRow {
    readonly archiveId: string
    readonly encryptionVersion: number
    readonly encryptionKeyId: string
    readonly nonce: Uint8Array
    readonly ciphertext: Uint8Array
    readonly createdAt: number
    readonly updatedAt: number
}

/**
 * Per-profile archive IDs and data-encryption keys wrapped with Postdot's rotatable
 * secret cipher. Rotating the installation secret key rewraps these rows without
 * changing the archive ID or DEK, so saved `.aes` profile archives stay readable.
 */
export function createAssistantBrowserProfilesStore(
    database: DatabaseHandle,
    cipher: SecretCipher,
    now = Date.now
) {
    const sql = database.sql
    const context = (archiveId: string, userId: string, profileName: string) =>
        ({ recordId: archiveId, purpose: [userId, profileName, 'browser-profile-key'] }) as const

    const readStatement = sql.statement<
        AssistantBrowserProfileRow,
        [userId: string, profileName: string]
    >(`
        select archive_id as "archiveId",
               encryption_version as "encryptionVersion",
               encryption_key_id as "encryptionKeyId",
               nonce,
               ciphertext,
               created_at as "createdAt",
               updated_at as "updatedAt"
        from assistant_browser_profiles
        where user_id = ?1 and profile_name = ?2
    `)

    const insertStatement = sql.statement<
        void,
        [
            userId: string,
            profileName: string,
            archiveId: string,
            encryptionVersion: number,
            encryptionKeyId: string,
            nonce: Uint8Array,
            ciphertext: Uint8Array,
            timestamp: number,
        ]
    >(`
        insert into assistant_browser_profiles (
            user_id, profile_name, archive_id, encryption_version, encryption_key_id,
            nonce, ciphertext, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
        on conflict (user_id, profile_name) do nothing
    `)

    const deleteStatement = sql.statement<void, [userId: string, profileName: string]>(`
        delete from assistant_browser_profiles
        where user_id = ?1 and profile_name = ?2
    `)

    const listStatement = sql.statement<
        {
            readonly profileName: string
            readonly archiveId: string
            readonly createdAt: number
            readonly updatedAt: number
        },
        [userId: string]
    >(`
        select profile_name as "profileName",
               archive_id as "archiveId",
               created_at as "createdAt",
               updated_at as "updatedAt"
        from assistant_browser_profiles
        where user_id = ?1
        order by profile_name
    `)

    async function read(
        userId: string,
        profileName: string
    ): Promise<AssistantBrowserProfileKey | null> {
        const row = await readStatement.get(userId, profileName)
        if (row === null) return null
        const profileKey = await cipher.decrypt(context(row.archiveId, userId, profileName), {
            version: row.encryptionVersion as 1,
            keyId: row.encryptionKeyId,
            nonce: row.nonce,
            ciphertext: row.ciphertext,
        })
        return {
            userId,
            profileName,
            archiveId: row.archiveId,
            profileKey,
            createdAt: Number(row.createdAt),
            updatedAt: Number(row.updatedAt),
        }
    }

    return {
        read,
        async getOrCreate(
            userId: string,
            profileName: string
        ): Promise<AssistantBrowserProfileKey> {
            const existing = await read(userId, profileName)
            if (existing !== null) return existing
            const archiveId = randomBytes(32).toString('hex')
            const profileKey = randomBytes(32).toString('hex')
            const encrypted = await cipher.encrypt(
                context(archiveId, userId, profileName),
                profileKey
            )
            const timestamp = now()
            await insertStatement.run(
                userId,
                profileName,
                archiveId,
                encrypted.version,
                encrypted.keyId,
                Buffer.from(encrypted.nonce),
                Buffer.from(encrypted.ciphertext),
                timestamp
            )
            const created = await read(userId, profileName)
            if (created === null) {
                throw new Error('Could not persist browser profile encryption key')
            }
            return created
        },
        async delete(userId: string, profileName: string): Promise<string | null> {
            const existing = await readStatement.get(userId, profileName)
            if (existing === null) return null
            await deleteStatement.run(userId, profileName)
            return existing.archiveId
        },
        list(userId: string) {
            return listStatement.all(userId)
        },
    }
}

export type AssistantBrowserProfilesStore = ReturnType<typeof createAssistantBrowserProfilesStore>
