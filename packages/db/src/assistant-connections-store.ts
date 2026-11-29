import type { DatabaseHandle } from './client'
import type { SecretCipher } from './encrypted-secret-crypto'

export interface AssistantConnectionRecord {
    readonly id: string
    readonly provider: string
    readonly label: string
    readonly baseUrl: string
    readonly enabled: boolean
    readonly modelsJson: string
    readonly contextWindow: number | null
    readonly apiKey?: string
    readonly createdAt: number
    readonly updatedAt: number
}

export interface AssistantConnectionWriteInput {
    readonly id: string
    readonly provider: string
    readonly label: string
    readonly baseUrl: string
    readonly enabled: boolean
    readonly modelsJson: string
    readonly contextWindow: number | null
    readonly apiKey?: string
    readonly createdAt?: number
}

export interface AssistantInstallationConfigRecord {
    readonly enabled: boolean
    readonly defaultConnectionId: string
    readonly defaultModel: string
    readonly maxRunning: number
    readonly maxTurns: number
    readonly answerTimeoutSeconds: number
    readonly retentionDays: number
    readonly updatedAt: number
}

export type AssistantInstallationConfigWriteInput = Omit<
    AssistantInstallationConfigRecord,
    'updatedAt'
>

interface RawConnectionRow {
    readonly id: string
    readonly provider: string
    readonly label: string
    readonly baseUrl: string
    readonly enabled: number
    readonly modelsJson: string
    readonly contextWindow: number | null
    readonly encryptionVersion: number | null
    readonly encryptionKeyId: string | null
    readonly apiKeyNonce: Uint8Array | null
    readonly apiKeyCiphertext: Uint8Array | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface RawConfigRow {
    readonly enabled: number
    readonly defaultConnectionId: string
    readonly defaultModel: string
    readonly maxRunning: number
    readonly maxTurns: number
    readonly answerTimeoutSeconds: number
    readonly retentionDays: number
    readonly updatedAt: number
}

/**
 * Multi-provider assistant settings store (SPEC-019 amendment, ISSUE-236).
 *
 * Provider connections live in `assistant_provider_connections` with each API key encrypted
 * individually under an AAD bound to that connection's ID. Installation-wide settings (enabled,
 * default connection/model and limits) live in `installation_assistant_config`.
 */
export function createAssistantConnectionsStore(
    database: DatabaseHandle,
    cipher: SecretCipher,
    options: { readonly now?: () => number } = {}
) {
    const { sql } = database
    const now = options.now ?? Date.now
    const keyContext = (id: string) =>
        ({ recordId: id, purpose: ['assistant-provider-connection'] }) as const

    const connectionColumns = `
        id,
        provider,
        label,
        base_url as "baseUrl",
        enabled,
        models_json as "modelsJson",
        context_window as "contextWindow",
        encryption_version as "encryptionVersion",
        encryption_key_id as "encryptionKeyId",
        api_key_nonce as "apiKeyNonce",
        api_key_ciphertext as "apiKeyCiphertext",
        created_at as "createdAt",
        updated_at as "updatedAt"
    `

    const readConfigStatement = sql.statement<RawConfigRow, []>(`
        select enabled,
               default_connection_id as "defaultConnectionId",
               default_model as "defaultModel",
               max_running as "maxRunning",
               max_turns as "maxTurns",
               answer_timeout_seconds as "answerTimeoutSeconds",
               retention_days as "retentionDays",
               updated_at as "updatedAt"
        from installation_assistant_config
        where id = 'default'
    `)

    const upsertConfigStatement = sql.statement<
        void,
        [number, string, string, number, number, number, number, number]
    >(`
        insert into installation_assistant_config (
            id,
            enabled,
            default_connection_id,
            default_model,
            max_running,
            max_turns,
            answer_timeout_seconds,
            retention_days,
            updated_at
        ) values ('default', ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
        on conflict (id) do update set
            enabled = excluded.enabled,
            default_connection_id = excluded.default_connection_id,
            default_model = excluded.default_model,
            max_running = excluded.max_running,
            max_turns = excluded.max_turns,
            answer_timeout_seconds = excluded.answer_timeout_seconds,
            retention_days = excluded.retention_days,
            updated_at = excluded.updated_at
    `)

    const listConnectionsStatement = sql.statement<RawConnectionRow, []>(`
        select ${connectionColumns}
        from assistant_provider_connections
        order by created_at asc, id asc
    `)

    const readConnectionStatement = sql.statement<RawConnectionRow, [string]>(`
        select ${connectionColumns}
        from assistant_provider_connections
        where id = ?1
    `)

    const upsertConnectionStatement = sql.statement<
        void,
        [
            string,
            string,
            string,
            string,
            number,
            string,
            number | null,
            number | null,
            string | null,
            Uint8Array | null,
            Uint8Array | null,
            number,
            number,
        ]
    >(`
        insert into assistant_provider_connections (
            id,
            provider,
            label,
            base_url,
            enabled,
            models_json,
            context_window,
            encryption_version,
            encryption_key_id,
            api_key_nonce,
            api_key_ciphertext,
            created_at,
            updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
        on conflict (id) do update set
            provider = excluded.provider,
            label = excluded.label,
            base_url = excluded.base_url,
            enabled = excluded.enabled,
            models_json = excluded.models_json,
            context_window = excluded.context_window,
            encryption_version = excluded.encryption_version,
            encryption_key_id = excluded.encryption_key_id,
            api_key_nonce = excluded.api_key_nonce,
            api_key_ciphertext = excluded.api_key_ciphertext,
            updated_at = excluded.updated_at
    `)

    const deleteConnectionStatement = sql.statement<void, [string]>(
        'delete from assistant_provider_connections where id = ?1'
    )

    const updateConnectionStatement = sql.statement<
        void,
        [
            string,
            string,
            string,
            string,
            number,
            string,
            number | null,
            number | null,
            string | null,
            Uint8Array | null,
            Uint8Array | null,
            number,
        ]
    >(`
        update assistant_provider_connections
        set provider = ?2,
            label = ?3,
            base_url = ?4,
            enabled = ?5,
            models_json = ?6,
            context_window = ?7,
            encryption_version = ?8,
            encryption_key_id = ?9,
            api_key_nonce = ?10,
            api_key_ciphertext = ?11,
            updated_at = ?12
        where id = ?1
    `)

    const countConversationsStatement = sql.statement<
        { readonly connectionId: string; readonly count: number },
        []
    >(`
        select connection_id as "connectionId", count(*) as count
        from assistant_conversations
        where connection_id != ''
        group by connection_id
    `)

    const backfillConversationsStatement = sql.statement<void, [string]>(
        "update assistant_conversations set connection_id = ?1 where connection_id = ''"
    )

    const backfillPreferencesStatement = sql.statement<void, [string]>(
        "update assistant_model_preferences set connection_id = ?1 where connection_id = ''"
    )

    async function decodeConnection(row: RawConnectionRow): Promise<AssistantConnectionRecord> {
        let apiKey: string | undefined
        if (
            row.apiKeyCiphertext !== null &&
            row.apiKeyNonce !== null &&
            row.encryptionVersion !== null &&
            row.encryptionKeyId !== null
        ) {
            apiKey = await cipher.decrypt(keyContext(row.id), {
                version: Number(row.encryptionVersion) as 1,
                keyId: row.encryptionKeyId,
                nonce: row.apiKeyNonce,
                ciphertext: row.apiKeyCiphertext,
            })
        }
        return {
            id: row.id,
            provider: row.provider,
            label: row.label,
            baseUrl: row.baseUrl,
            enabled: Number(row.enabled) === 1,
            modelsJson: row.modelsJson,
            contextWindow: row.contextWindow === null ? null : Number(row.contextWindow),
            ...(apiKey === undefined ? {} : { apiKey }),
            createdAt: Number(row.createdAt),
            updatedAt: Number(row.updatedAt),
        }
    }

    function decodeConfig(row: RawConfigRow): AssistantInstallationConfigRecord {
        return {
            enabled: Number(row.enabled) === 1,
            defaultConnectionId: row.defaultConnectionId,
            defaultModel: row.defaultModel,
            maxRunning: Number(row.maxRunning),
            maxTurns: Number(row.maxTurns),
            answerTimeoutSeconds: Number(row.answerTimeoutSeconds),
            retentionDays: Number(row.retentionDays),
            updatedAt: Number(row.updatedAt),
        }
    }

    async function runUpsertConnection(
        input: AssistantConnectionWriteInput,
        timestamp: number
    ): Promise<void> {
        const encrypted =
            input.apiKey === undefined
                ? null
                : await cipher.encrypt(keyContext(input.id), input.apiKey)
        await upsertConnectionStatement.run(
            input.id,
            input.provider,
            input.label,
            input.baseUrl,
            input.enabled ? 1 : 0,
            input.modelsJson,
            input.contextWindow,
            encrypted === null ? null : encrypted.version,
            encrypted === null ? null : encrypted.keyId,
            encrypted === null ? null : Buffer.from(encrypted.nonce),
            encrypted === null ? null : Buffer.from(encrypted.ciphertext),
            input.createdAt ?? timestamp,
            timestamp
        )
    }

    async function runUpdateConnection(
        input: AssistantConnectionWriteInput,
        timestamp: number
    ): Promise<boolean> {
        const encrypted =
            input.apiKey === undefined
                ? null
                : await cipher.encrypt(keyContext(input.id), input.apiKey)
        const result = await updateConnectionStatement.run(
            input.id,
            input.provider,
            input.label,
            input.baseUrl,
            input.enabled ? 1 : 0,
            input.modelsJson,
            input.contextWindow,
            encrypted === null ? null : encrypted.version,
            encrypted === null ? null : encrypted.keyId,
            encrypted === null ? null : Buffer.from(encrypted.nonce),
            encrypted === null ? null : Buffer.from(encrypted.ciphertext),
            timestamp
        )
        return result.changes > 0
    }

    async function runUpsertConfig(
        input: AssistantInstallationConfigWriteInput,
        timestamp: number
    ): Promise<void> {
        await upsertConfigStatement.run(
            input.enabled ? 1 : 0,
            input.defaultConnectionId,
            input.defaultModel,
            input.maxRunning,
            input.maxTurns,
            input.answerTimeoutSeconds,
            input.retentionDays,
            timestamp
        )
    }

    return {
        async readConfig(): Promise<AssistantInstallationConfigRecord | null> {
            const row = await readConfigStatement.get()
            return row === null ? null : decodeConfig(row)
        },

        async writeConfig(
            input: AssistantInstallationConfigWriteInput
        ): Promise<AssistantInstallationConfigRecord> {
            const timestamp = now()
            await runUpsertConfig(input, timestamp)
            return { ...input, updatedAt: timestamp }
        },

        async listConnections(): Promise<AssistantConnectionRecord[]> {
            const rows = await listConnectionsStatement.all()
            return Promise.all(rows.map(decodeConnection))
        },

        async readConnection(id: string): Promise<AssistantConnectionRecord | null> {
            const row = await readConnectionStatement.get(id)
            return row === null ? null : decodeConnection(row)
        },

        async upsertConnection(
            input: AssistantConnectionWriteInput
        ): Promise<AssistantConnectionRecord> {
            const timestamp = now()
            await runUpsertConnection(input, timestamp)
            const stored = await readConnectionStatement.get(input.id)
            if (stored === null) throw new Error('Assistant provider connection was not saved')
            return decodeConnection(stored)
        },

        async deleteConnection(id: string): Promise<boolean> {
            const existing = await readConnectionStatement.get(id)
            if (existing === null) return false
            await deleteConnectionStatement.run(id)
            return true
        },

        async countConversationsByConnection(): Promise<Record<string, number>> {
            const rows = await countConversationsStatement.all()
            return Object.fromEntries(rows.map(row => [row.connectionId, Number(row.count)]))
        },

        /**
         * Atomically migrates a decrypted legacy single-provider configuration into
         * `installation_assistant_config` and `assistant_provider_connections`, backfilling
         * existing conversations. No-op when `installation_assistant_config` already exists.
         */
        async migrateLegacy(input: {
            readonly config: AssistantInstallationConfigWriteInput
            readonly connection?: AssistantConnectionWriteInput
            readonly backfillConnectionId?: string
        }): Promise<boolean> {
            const timestamp = now()
            return sql.transaction(async () => {
                const existing = await readConfigStatement.get()
                if (existing !== null) return false
                if (input.connection !== undefined) {
                    await runUpsertConnection(input.connection, timestamp)
                }
                await runUpsertConfig(input.config, timestamp)
                if (input.backfillConnectionId !== undefined) {
                    await backfillConversationsStatement.run(input.backfillConnectionId)
                    await backfillPreferencesStatement.run(input.backfillConnectionId)
                }
                return true
            }, 'immediate')
        },

        /**
         * Writes config and any new/updated connections in one transaction.
         * Entries in `updateConnections` require the row to already exist; if any row is missing
         * (for example deleted by another server), the transaction rolls back and returns `false`.
         */
        async saveSnapshot(input: {
            readonly config: AssistantInstallationConfigWriteInput
            readonly connections?: readonly AssistantConnectionWriteInput[]
            readonly updateConnections?: readonly AssistantConnectionWriteInput[]
            readonly deleteConnectionIds?: readonly string[]
            readonly backfillConnectionId?: string
        }): Promise<boolean> {
            const timestamp = now()
            const missingConnection = Symbol('missing-connection')
            try {
                await sql.transaction(async () => {
                    for (const connection of input.updateConnections ?? []) {
                        if (!(await runUpdateConnection(connection, timestamp))) {
                            throw missingConnection
                        }
                    }
                    for (const id of input.deleteConnectionIds ?? []) {
                        await deleteConnectionStatement.run(id)
                    }
                    for (const connection of input.connections ?? []) {
                        await runUpsertConnection(connection, timestamp)
                    }
                    await runUpsertConfig(input.config, timestamp)
                    if (input.backfillConnectionId !== undefined) {
                        await backfillConversationsStatement.run(input.backfillConnectionId)
                        await backfillPreferencesStatement.run(input.backfillConnectionId)
                    }
                }, 'immediate')
                return true
            } catch (error) {
                if (error === missingConnection) return false
                throw error
            }
        },
    }
}

export type AssistantConnectionsStore = ReturnType<typeof createAssistantConnectionsStore>
