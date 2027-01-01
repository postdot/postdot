import { createHash } from 'node:crypto'

import type { DatabaseHandle } from './client'
import {
    createSecretCipher,
    type EncryptedSecretEnvelope,
    type SecretCipherContext,
    type SecretKeyOptions,
} from './encrypted-secret-crypto'
import type { SqlValue } from './sql/port'

type KeySelection = { readonly keyId: string; readonly keyDigest: string }
export type StoredSecretKeySource = KeySource
type KeySource = {
    readonly initialKeyId: string
    readonly keys: ReadonlyMap<string, Uint8Array>
    readonly additionalGroups?: readonly StoredSecretGroup[]
}

// A domain-separated fingerprint detects mismatched key material without storing the key.
function keyDigest(key: Uint8Array): string {
    return createHash('sha256').update('postdot.stored-secret-key.v1\0').update(key).digest('hex')
}

const selectionSql = `
    select key_id as "keyId", key_digest as "keyDigest"
    from installation_secret_key where id = 'default'
`

export async function resolveStoredSecretKey(
    database: DatabaseHandle,
    source: KeySource
): Promise<SecretKeyOptions> {
    const saved = await database.sql.statement<KeySelection>(selectionSql).get()
    const keyId = saved?.keyId ?? source.initialKeyId
    const key = requireKey(source, keyId)
    if (saved && saved.keyDigest !== keyDigest(key)) {
        throw new Error('Configured key material does not match the saved active secret key')
    }
    return { keyId, key, readKeys: source.keys }
}

/** Seed the write key on first startup. Later starts use the saved selection. */
export async function initializeStoredSecretKey(
    database: DatabaseHandle,
    source: KeySource
): Promise<SecretKeyOptions> {
    if ((await database.sql.statement<KeySelection>(selectionSql).get()) === null) {
        const initial = await resolveStoredSecretKey(database, source)
        await verifyStoredSecrets(database, initial, source.additionalGroups)
        await database.sql
            .statement(`
            insert into installation_secret_key (id, key_id, key_digest)
            values ('default', ?1, ?2) on conflict (id) do nothing
        `)
            .run(initial.keyId, keyDigest(initial.key))
    }
    return resolveStoredSecretKey(database, source)
}

function requireKey(source: KeySource, id: string): Uint8Array {
    const key = source.keys.get(id)
    if (key?.byteLength !== 32) {
        throw new Error('Valid key material is required for the selected secret key ID')
    }
    return key
}

type SecretColumn = {
    readonly ciphertext: string
    readonly nonce: string
    readonly purpose: readonly string[]
}

export type StoredSecretGroup = {
    readonly table: string
    readonly domain: string
    readonly key: string
    readonly version: string | null
    readonly identity: readonly string[]
    readonly recordId: string
    readonly columns: readonly SecretColumn[]
}

const column = (prefix: string, ...purpose: string[]): SecretColumn => ({
    ciphertext: `${prefix}ciphertext`,
    nonce: `${prefix}nonce`,
    purpose,
})

const settings = (name: string, purpose: string, domain = name) => ({
    table: `installation_${name}_settings`,
    domain: `postdot.installation-${domain}`,
    key: 'encryption_key_id',
    version: 'encryption_version',
    identity: ['id'],
    recordId: 'id',
    columns: [column('', purpose)],
})

const publisherAttempt = (prefix: string, field: string): StoredSecretGroup => ({
    table: 'oauth_authorization_attempts',
    domain: 'postdot.publisher-secret',
    key: `${prefix}_encryption_key_id`,
    version: `${prefix}_encryption_version`,
    identity: ['id'],
    recordId: 'id',
    columns: [column(`${field}_`, '$provider_id', field)],
})

const webhook = (prefix: string): StoredSecretGroup => ({
    table: 'webhook_subscriptions',
    domain: 'postdot.webhook-subscription-secret',
    key: `${prefix}encryption_key_id`,
    version: `${prefix}encryption_version`,
    identity: ['id'],
    recordId: 'id',
    columns: [column(prefix, '$project_id', `$${prefix}version`)],
})

// Group envelopes that share key/version columns so each row changes atomically.
// Every encrypted column must be listed here or in a provider group, or rotation skips it.
export const storedSecretGroups: readonly StoredSecretGroup[] = [
    {
        table: 'publisher_credentials',
        domain: 'postdot.publisher-secret',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['id'],
        recordId: 'id',
        columns: ['access_token', 'refresh_token', 'provider_session'].map(field =>
            column(`${field}_`, '$provider_id', field)
        ),
    },
    publisherAttempt('pkce', 'pkce_verifier'),
    publisherAttempt('provider_state', 'provider_state'),
    {
        table: 'provider_application_configurations',
        domain: 'postdot.provider-application',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['id'],
        recordId: 'id',
        columns: [column('client_secret_', '$provider_id', 'client_secret')],
    },
    webhook('secret_'),
    webhook('previous_secret_'),
    {
        table: 'notification_destination_secrets',
        domain: 'postdot.notification-destination-secret',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['id'],
        recordId: 'id',
        columns: [column('', '$transport_id', '$version')],
    },
    {
        table: 'user_notification_channel_secrets',
        domain: 'postdot.personal-notification',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['id'],
        recordId: 'id',
        columns: [column('', '$channel', '$version')],
    },
    settings('email', 'smtp-configuration'),
    settings('oidc', 'oidc-configuration'),
    settings('assistant', 'assistant-configuration'),
    settings('transcription', 'transcription-configuration'),
    settings('web_search', 'web-search-configuration', 'web-search'),
    settings('gif', 'gif-configuration'),
    settings('backup_bucket', 'backup-bucket-configuration', 'backup-bucket'),
    {
        table: 'assistant_provider_connections',
        domain: 'postdot.installation-assistant',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['id'],
        recordId: 'id',
        columns: [column('api_key_', 'assistant-provider-connection')],
    },
    {
        table: 'assistant_people',
        domain: 'postdot.assistant-people',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['user_id'],
        recordId: 'user_id',
        columns: [column('', 'assistant-api-key')],
    },
    {
        table: 'service_settings',
        domain: 'postdot.project-service',
        key: 'encryption_key_id',
        version: null,
        identity: ['service'],
        recordId: 'service',
        columns: [column('', 'application', '$client_id')],
    },
    {
        table: 'project_services',
        domain: 'postdot.project-service',
        key: 'encryption_key_id',
        version: null,
        identity: ['id'],
        recordId: 'id',
        columns: [column('', '$project_id', '$service')],
    },
    // Project browser sessions (SPEC-022 PR 2).
    {
        table: 'project_browser_sessions',
        domain: 'postdot.project-browser-session',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['project_id', 'name'],
        recordId: 'archive_id',
        columns: [column('', '$project_id', '$name', 'browser-project-key')],
    },
    // Kept one release after the 0053 migration emptied it, for rolling
    // upgrade and rollback; drop with the table next release.
    {
        table: 'assistant_browser_profiles',
        domain: 'postdot.assistant-browser-profile',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['user_id', 'profile_name'],
        recordId: 'archive_id',
        columns: [column('', '$user_id', '$profile_name', 'browser-profile-key')],
    },
    // Installation push signing identity (ADR-115): same purpose parts the
    // push device store encrypts with.
    {
        table: 'installation_push_identity',
        domain: 'postdot.push',
        key: 'encryption_key_id',
        version: 'encryption_version',
        identity: ['id'],
        recordId: 'id',
        columns: [column('private_key_', 'installation-push-key')],
    },
    // browser_archive_purges is deliberately absent: it holds no key
    // material (sign-out destroys the wrapped key row first), so there is
    // nothing to rotate.
]

type Row = Record<string, SqlValue>
const batchSize = 100

function readSecret(group: StoredSecretGroup, field: SecretColumn, row: Row) {
    const ciphertext = row[field.ciphertext]
    const nonce = row[field.nonce]
    if (ciphertext === null && nonce === null) return null
    if (!(ciphertext instanceof Uint8Array) || !(nonce instanceof Uint8Array)) {
        throw new Error('Invalid stored secret envelope')
    }
    return {
        context: {
            recordId: String(row[group.recordId]),
            purpose: field.purpose.map(part =>
                part.startsWith('$') ? String(row[part.slice(1)]) : part
            ),
        } satisfies SecretCipherContext,
        envelope: {
            version: Number(group.version === null ? 1 : row[group.version]),
            keyId: String(row[group.key]),
            nonce,
            ciphertext,
        } as EncryptedSecretEnvelope,
    }
}

/** Run under the installation's offline maintenance lock. */
export async function verifyStoredSecrets(
    database: DatabaseHandle,
    keys: SecretKeyOptions,
    additionalGroups: readonly StoredSecretGroup[] = []
): Promise<{ readonly activeKeyId: string; readonly remaining: number }> {
    let remaining = 0
    for (const group of [...storedSecretGroups, ...additionalGroups]) {
        const cipher = createSecretCipher({ ...keys, domain: group.domain })
        const select = database.sql.statement<Row>(`
            select * from ${group.table} where ${group.key} is not null
            order by ${group.identity.join(', ')} limit ${batchSize} offset ?1
        `)
        for (let offset = 0; ; offset += batchSize) {
            const rows = await select.all(offset)
            for (const row of rows) {
                try {
                    for (const field of group.columns) {
                        const secret = readSecret(group, field, row)
                        if (secret !== null) await cipher.decrypt(secret.context, secret.envelope)
                    }
                } catch (error) {
                    throw new Error(`Could not authenticate stored secrets in ${group.table}`, {
                        cause: error,
                    })
                }
                if (row[group.key] !== keys.keyId) remaining++
            }
            if (rows.length < batchSize) break
        }
    }
    return { activeKeyId: keys.keyId, remaining }
}

/** Run under the installation's offline maintenance lock. Completed batches are restartable. */
export async function rotateStoredSecrets(
    database: DatabaseHandle,
    source: KeySource,
    targetId: string,
    options: { readonly maxBatches?: number } = {}
): Promise<{ readonly activeKeyId: string; readonly remaining: number }> {
    const current = await resolveStoredSecretKey(database, source)
    const targetKey = requireKey(source, targetId)
    const digest = keyDigest(targetKey)
    if (current.keyId !== targetId && keyDigest(current.key) === digest) {
        throw new Error('Rotation requires different key material')
    }
    const target = { keyId: targetId, key: targetKey, readKeys: source.keys }
    // Authenticate every existing envelope before switching the write key.
    await verifyStoredSecrets(database, target, source.additionalGroups)
    await database.sql
        .statement(`
        insert into installation_secret_key (id, key_id, key_digest) values ('default', ?1, ?2)
        on conflict (id) do update set key_id = excluded.key_id, key_digest = excluded.key_digest
    `)
        .run(targetId, digest)

    let batches = 0
    for (const group of [...storedSecretGroups, ...(source.additionalGroups ?? [])]) {
        const cipher = createSecretCipher({ ...target, domain: group.domain })
        const select = database.sql.statement<Row>(`
            select * from ${group.table} where ${group.key} <> ?1
            order by ${group.identity.join(', ')} limit ${batchSize}
        `)
        const updateColumns = [
            group.key,
            ...group.columns.flatMap(field => [field.nonce, field.ciphertext]),
        ]
        const identity = group.identity.map(
            (name, i) => `${name} = ?${updateColumns.length + i + 1}`
        )
        const update = database.sql.statement(`
            update ${group.table}
            set ${updateColumns.map((name, i) => `${name} = ?${i + 1}`).join(', ')}
            where ${identity.join(' and ')}
        `)
        while (batches < (options.maxBatches ?? Infinity)) {
            const count = await database.sql.transaction(async () => {
                const rows = await select.all(targetId)
                for (const row of rows) {
                    const values: SqlValue[] = [targetId]
                    for (const field of group.columns) {
                        const secret = readSecret(group, field, row)
                        const next =
                            secret === null
                                ? null
                                : await cipher.encrypt(
                                      secret.context,
                                      await cipher.decrypt(secret.context, secret.envelope)
                                  )
                        values.push(next?.nonce ?? null, next?.ciphertext ?? null)
                    }
                    await update.run(...values, ...group.identity.map(name => row[name]!))
                }
                return rows.length
            }, 'immediate')
            if (count === 0) break
            batches++
        }
        if (batches >= (options.maxBatches ?? Infinity)) break
    }
    return verifyStoredSecrets(database, target, source.additionalGroups)
}

/**
 * What stays, unusable, when its secret cannot be read: the record is worth more than its
 * secret, and a person gives the secret again. Every other record is only its secret and goes.
 */
const recordsThatOutliveTheirSecret: Readonly<Record<string, string>> = {
    publisher_credentials: "state = 'reconnect_required'",
    provider_application_configurations: "state = 'disabled'",
    webhook_subscriptions: "state = 'paused'",
    notification_destination_secrets: '',
}

/** Whether this server holds the key a database was encrypted with. */
export function holdsStoredSecretKey(
    source: Pick<KeySource, 'keys'>,
    key: { readonly id: string; readonly fingerprint: string } | null
): boolean {
    if (key === null) return true
    const held = source.keys.get(key.id)
    return held !== undefined && keyDigest(held) === key.fingerprint
}

/**
 * Makes a restored database usable by a server that has another encryption key. Posts and
 * channels stay; the accounts ask to be connected again, instead of a server that refuses to
 * start on secrets nobody can read. Does nothing when the key is known.
 */
export async function adoptRestoredSecrets(
    database: DatabaseHandle,
    source: KeySource
): Promise<'kept' | 'lost'> {
    const saved = await database.sql.statement<KeySelection>(selectionSql).get()
    if (
        saved === null ||
        holdsStoredSecretKey(source, { id: saved.keyId, fingerprint: saved.keyDigest })
    )
        return 'kept'

    const keyId = source.initialKeyId
    const key = requireKey(source, keyId)
    await database.sql.transaction(async () => {
        for (const group of [...storedSecretGroups, ...(source.additionalGroups ?? [])]) {
            const cipher = createSecretCipher({
                keyId,
                key,
                readKeys: source.keys,
                domain: group.domain,
            })
            const where = group.identity.map(name => `${name} = ?`).join(' and ')
            const kept = recordsThatOutliveTheirSecret[group.table]
            const rows = await database.sql
                .statement<Row>(`select * from ${group.table} where ${group.key} is not null`)
                .all()
            for (const row of rows) {
                const identity = group.identity.map(name => row[name]!)
                const secrets = group.columns.map(field => readSecret(group, field, row))
                const readable = await Promise.all(
                    secrets.map(secret =>
                        secret === null
                            ? true
                            : cipher.decrypt(secret.context, secret.envelope).then(
                                  () => true,
                                  () => false
                              )
                    )
                )
                if (readable.every(Boolean)) continue
                if (kept === undefined) {
                    await database.sql
                        .statement(`delete from ${group.table} where ${where}`)
                        .run(...identity)
                    continue
                }
                // The schema wants a secret there: a random one, that opens nothing.
                const names = [group.key]
                const values: SqlValue[] = [keyId]
                for (const [index, secret] of secrets.entries()) {
                    if (secret === null) continue
                    const field = group.columns[index]!
                    const unusable = await cipher.encrypt(secret.context, crypto.randomUUID())
                    names.push(field.nonce, field.ciphertext)
                    values.push(unusable.nonce, unusable.ciphertext)
                }
                const sets = names.map(name => `${name} = ?`)
                if (kept !== '') sets.push(kept)
                await database.sql
                    .statement(`update ${group.table} set ${sets.join(', ')} where ${where}`)
                    .run(...values, ...identity)
            }
        }
        await database.sql
            .statement(
                "update installation_secret_key set key_id = ?1, key_digest = ?2 where id = 'default'"
            )
            .run(keyId, keyDigest(key))
    }, 'immediate')
    return 'lost'
}
