import type { DatabaseHandle } from './client'
import type { SecretCipher } from './encrypted-secret-crypto'

interface InstallationEmailSettingsRow {
    readonly encryptionVersion: number
    readonly encryptionKeyId: string
    readonly nonce: Uint8Array
    readonly ciphertext: Uint8Array
}

export function createInstallationEmailSettingsStore(
    database: DatabaseHandle,
    cipher: SecretCipher
) {
    return createEncryptedSettingsStore(database, cipher, {
        table: 'installation_email_settings',
        purpose: 'smtp-configuration',
    })
}

/** Single sign-on settings: issuer, client and its secret, encrypted as one record. */
export function createInstallationOidcSettingsStore(
    database: DatabaseHandle,
    cipher: SecretCipher
) {
    return createEncryptedSettingsStore(database, cipher, {
        table: 'installation_oidc_settings',
        purpose: 'oidc-configuration',
    })
}

/** Assistant settings: model provider, its key and the limits, encrypted as one record. */
export function createInstallationAssistantSettingsStore(
    database: DatabaseHandle,
    cipher: SecretCipher
) {
    return createEncryptedSettingsStore(database, cipher, {
        table: 'installation_assistant_settings',
        purpose: 'assistant-configuration',
    })
}

/** Dictation settings: transcription provider, its key and the recording limit (SPEC-019). */
export function createInstallationTranscriptionSettingsStore(
    database: DatabaseHandle,
    cipher: SecretCipher
) {
    return createEncryptedSettingsStore(database, cipher, {
        table: 'installation_transcription_settings',
        purpose: 'transcription-configuration',
    })
}

/** Assistant web search: the search service, its key and the SearXNG address (SPEC-019). */
export function createInstallationWebSearchSettingsStore(
    database: DatabaseHandle,
    cipher: SecretCipher
) {
    return createEncryptedSettingsStore(database, cipher, {
        table: 'installation_web_search_settings',
        purpose: 'web-search-configuration',
    })
}

/** GIF picker: the self-hoster's own provider key, the provider and the enabled switch. */
export function createInstallationGifSettingsStore(database: DatabaseHandle, cipher: SecretCipher) {
    return createEncryptedSettingsStore(database, cipher, {
        table: 'installation_gif_settings',
        purpose: 'gif-configuration',
    })
}

/** Where copies of the backups are sent: the bucket, its folder and its keys (SPEC-029). */
export function createInstallationBackupBucketStore(
    database: DatabaseHandle,
    cipher: SecretCipher
) {
    return createEncryptedSettingsStore(database, cipher, {
        table: 'installation_backup_bucket_settings',
        purpose: 'backup-bucket-configuration',
    })
}

/** One encrypted JSON record per installation, read and replaced as a whole. */
function createEncryptedSettingsStore(
    database: DatabaseHandle,
    cipher: SecretCipher,
    options: {
        readonly table:
            | 'installation_email_settings'
            | 'installation_oidc_settings'
            | 'installation_assistant_settings'
            | 'installation_transcription_settings'
            | 'installation_web_search_settings'
            | 'installation_gif_settings'
            | 'installation_backup_bucket_settings'
        readonly purpose: string
    }
) {
    const context = { recordId: 'default', purpose: [options.purpose] } as const
    const sql = database.sql
    const readStatement = sql.statement<InstallationEmailSettingsRow, []>(`
        select encryption_version as "encryptionVersion",
               encryption_key_id as "encryptionKeyId",
               nonce,
               ciphertext
        from ${options.table}
        where id = 'default'
    `)
    const writeStatement = sql.statement<
        void,
        [
            encryptionVersion: number,
            encryptionKeyId: string,
            nonce: Uint8Array,
            ciphertext: Uint8Array,
            updatedAt: number,
        ]
    >(`
        insert into ${options.table} (
            id,
            encryption_version,
            encryption_key_id,
            nonce,
            ciphertext,
            updated_at
        ) values ('default', ?1, ?2, ?3, ?4, ?5)
        on conflict (id) do update set
            encryption_version = excluded.encryption_version,
            encryption_key_id = excluded.encryption_key_id,
            nonce = excluded.nonce,
            ciphertext = excluded.ciphertext,
            updated_at = excluded.updated_at
    `)
    const deleteStatement = sql.statement<void, []>(
        `delete from ${options.table} where id = 'default'`
    )

    return {
        async read(): Promise<string | null> {
            const row = await readStatement.get()
            if (row === null) return null
            return cipher.decrypt(context, {
                version: row.encryptionVersion as 1,
                keyId: row.encryptionKeyId,
                nonce: row.nonce,
                ciphertext: row.ciphertext,
            })
        },
        async write(payload: string) {
            const encrypted = await cipher.encrypt(context, payload)
            await writeStatement.run(
                encrypted.version,
                encrypted.keyId,
                Buffer.from(encrypted.nonce),
                Buffer.from(encrypted.ciphertext),
                Date.now()
            )
        },
        async remove() {
            await deleteStatement.run()
        },
    }
}
