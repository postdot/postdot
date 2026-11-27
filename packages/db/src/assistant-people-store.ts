import type { DatabaseHandle } from './client'
import type { SecretCipher } from './encrypted-secret-crypto'

export interface AssistantPerson {
    readonly userId: string
    /** The person's "Studio assistant" API key, through which the assistant calls Postdot. */
    readonly apiKeyId: string
    readonly token: string
    readonly lastActiveAt: number
}

interface AssistantPersonRow {
    readonly apiKeyId: string
    readonly encryptionVersion: number
    readonly encryptionKeyId: string
    readonly nonce: Uint8Array
    readonly ciphertext: Uint8Array
    readonly lastActiveAt: number
}

/**
 * Who uses the assistant: each person's assistant API key, encrypted and bound to that
 * person, and when they last used it, which drives history retention.
 */
export function createAssistantPeopleStore(database: DatabaseHandle, cipher: SecretCipher) {
    const sql = database.sql
    const context = (userId: string) =>
        ({ recordId: userId, purpose: ['assistant-api-key'] }) as const
    const readStatement = sql.statement<AssistantPersonRow, [userId: string]>(`
        select api_key_id as "apiKeyId",
               encryption_version as "encryptionVersion",
               encryption_key_id as "encryptionKeyId",
               nonce,
               ciphertext,
               last_active_at as "lastActiveAt"
        from assistant_people
        where user_id = ?1
    `)
    const writeStatement = sql.statement<
        void,
        [
            userId: string,
            apiKeyId: string,
            encryptionVersion: number,
            encryptionKeyId: string,
            nonce: Uint8Array,
            ciphertext: Uint8Array,
            now: number,
        ]
    >(`
        insert into assistant_people (
            user_id, api_key_id, encryption_version, encryption_key_id, nonce, ciphertext,
            created_at, last_active_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
        on conflict (user_id) do update set
            api_key_id = excluded.api_key_id,
            encryption_version = excluded.encryption_version,
            encryption_key_id = excluded.encryption_key_id,
            nonce = excluded.nonce,
            ciphertext = excluded.ciphertext,
            last_active_at = excluded.last_active_at
    `)
    const touchStatement = sql.statement<void, [userId: string, now: number]>(`
        update assistant_people set last_active_at = ?2 where user_id = ?1
    `)
    const deleteStatement = sql.statement<void, [userId: string]>(`
        delete from assistant_people where user_id = ?1
    `)
    const inactiveStatement = sql.statement<{ readonly userId: string }, [cutoff: number]>(`
        select user_id as "userId" from assistant_people
        where last_active_at < ?1
        order by last_active_at, user_id
    `)

    return {
        async read(userId: string): Promise<AssistantPerson | null> {
            const row = await readStatement.get(userId)
            if (row === null) return null
            const token = await cipher.decrypt(context(userId), {
                version: row.encryptionVersion as 1,
                keyId: row.encryptionKeyId,
                nonce: row.nonce,
                ciphertext: row.ciphertext,
            })
            return { userId, apiKeyId: row.apiKeyId, token, lastActiveAt: row.lastActiveAt }
        },
        async write(userId: string, apiKeyId: string, token: string, now: number) {
            const encrypted = await cipher.encrypt(context(userId), token)
            await writeStatement.run(
                userId,
                apiKeyId,
                encrypted.version,
                encrypted.keyId,
                Buffer.from(encrypted.nonce),
                Buffer.from(encrypted.ciphertext),
                now
            )
        },
        async touch(userId: string, now: number) {
            await touchStatement.run(userId, now)
        },
        async delete(userId: string) {
            await deleteStatement.run(userId)
        },
        /** People whose last use is older than `cutoff`, oldest first. */
        async inactiveSince(cutoff: number): Promise<readonly string[]> {
            return (await inactiveStatement.all(cutoff)).map(row => row.userId)
        },
    }
}
export type AssistantPeopleStore = ReturnType<typeof createAssistantPeopleStore>
