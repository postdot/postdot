import { describe, expect, it } from 'bun:test'

import { createAssistantConnectionsStore } from './assistant-connections-store'
import { createAssistantConversationStore } from './assistant-conversation-store'
import { createSecretCipher } from './encrypted-secret-crypto'
import { createInstallationAssistantSettingsStore } from './installation-email-settings-store'
import { loadPortableMigrations, runPortableMigrations } from './sql/migrator'
import { testEngines } from './sql/test-engines'
import { closeTestDatabase, openTestDatabase } from './testing'

function testCipher() {
    return createSecretCipher({
        domain: 'postdot.installation-assistant',
        keyId: 'test-v1',
        key: new Uint8Array(32).fill(9),
    })
}

describe('assistant connections store', () => {
    it('stores encrypted per-connection keys, config, conversation counts and deletes cleanly', async () => {
        const { database } = await openTestDatabase()
        try {
            const cipher = testCipher()
            let clock = 1_000
            const store = createAssistantConnectionsStore(database, cipher, {
                now: () => (clock += 100),
            })
            const conversations = createAssistantConversationStore(database)
            const insertUser = database.sql.statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
            )
            await insertUser.run('ada', 'ada@postdot.test')

            expect(await store.readConfig()).toBeNull()
            expect(await store.listConnections()).toEqual([])

            const openai = await store.upsertConnection({
                id: 'conn-openai',
                provider: 'openai',
                label: 'Team OpenAI',
                baseUrl: '',
                enabled: true,
                modelsJson: JSON.stringify([{ id: 'gpt-5', note: 'Reasoning' }]),
                contextWindow: null,
                apiKey: 'sk-openai-secret',
            })
            const ollama = await store.upsertConnection({
                id: 'conn-ollama',
                provider: 'openai-compatible',
                label: 'Local Ollama',
                baseUrl: 'http://ollama:11434/v1',
                enabled: true,
                modelsJson: JSON.stringify([{ id: 'qwen3:8b' }]),
                contextWindow: 32_000,
            })

            expect(openai.apiKey).toBe('sk-openai-secret')
            expect(ollama.apiKey).toBeUndefined()

            // Keys are encrypted at rest and never stored in plaintext.
            const raw = await database.sql
                .statement<{
                    apiKeyCiphertext: Uint8Array | null
                    apiKeyNonce: Uint8Array | null
                }>(
                    'select api_key_ciphertext as "apiKeyCiphertext", api_key_nonce as "apiKeyNonce" from assistant_provider_connections where id = \'conn-openai\''
                )
                .get()
            expect(raw?.apiKeyCiphertext).not.toBeNull()
            expect(Buffer.from(raw!.apiKeyCiphertext!).toString('utf8')).not.toContain(
                'sk-openai-secret'
            )

            await store.writeConfig({
                enabled: true,
                defaultConnectionId: 'conn-openai',
                defaultModel: 'gpt-5',
                maxRunning: 4,
                maxTurns: 12,
                answerTimeoutSeconds: 120,
                retentionDays: 90,
            })
            expect(await store.readConfig()).toMatchObject({
                enabled: true,
                defaultConnectionId: 'conn-openai',
                defaultModel: 'gpt-5',
            })

            await conversations.create('ada', 'conv-1', 'gpt-5', 500, 'conn-openai', 'high')
            await conversations.create('ada', 'conv-2', 'gpt-5', 600, 'conn-openai', null)
            await conversations.create('ada', 'conv-3', 'qwen3:8b', 700, 'conn-ollama', null)
            expect(await store.countConversationsByConnection()).toEqual({
                'conn-openai': 2,
                'conn-ollama': 1,
            })

            // Updating a connection keeps createdAt and replaces the encrypted key cleanly.
            const updated = await store.upsertConnection({
                id: 'conn-openai',
                provider: 'openai',
                label: 'Updated OpenAI',
                baseUrl: '',
                enabled: false,
                modelsJson: JSON.stringify([{ id: 'gpt-5-mini' }]),
                contextWindow: 64_000,
                apiKey: 'sk-openai-rotated',
            })
            expect(updated.createdAt).toBe(openai.createdAt)
            expect(updated.updatedAt).toBeGreaterThan(openai.updatedAt)
            expect(updated.apiKey).toBe('sk-openai-rotated')
            expect(updated.enabled).toBe(false)

            expect(await store.deleteConnection('conn-ollama')).toBe(true)
            expect(await store.deleteConnection('conn-ollama')).toBe(false)
            expect((await store.listConnections()).map(item => item.id)).toEqual(['conn-openai'])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('migrates a legacy single-provider configuration atomically and keeps the legacy row intact', async () => {
        const { database } = await openTestDatabase()
        try {
            const cipher = testCipher()
            const legacyStore = createInstallationAssistantSettingsStore(database, cipher)
            const store = createAssistantConnectionsStore(database, cipher)
            const conversations = createAssistantConversationStore(database)
            const insertUser = database.sql.statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
            )
            await insertUser.run('ada', 'ada@postdot.test')

            // Seed a legacy encrypted settings row and legacy conversation/preference rows (connection_id = '').
            await legacyStore.write(
                JSON.stringify({
                    enabled: true,
                    provider: 'openrouter',
                    baseUrl: '',
                    model: 'anthropic/claude-sonnet-4-5',
                    models: [{ id: 'anthropic/claude-sonnet-4-5', note: 'Default' }],
                    contextWindow: null,
                    limits: {
                        maxRunning: 6,
                        maxTurns: 15,
                        answerTimeoutSeconds: 180,
                        retentionDays: 60,
                    },
                    apiKey: 'sk-or-legacy',
                })
            )
            await conversations.create('ada', 'legacy-conv', 'anthropic/claude-sonnet-4-5', 100)
            await database.sql
                .statement(
                    "insert into assistant_model_preferences (user_id, connection_id, model, reasoning_level) values ('ada', '', 'anthropic/claude-sonnet-4-5', null)"
                )
                .run()

            const migrated = await store.migrateLegacy({
                config: {
                    enabled: true,
                    defaultConnectionId: 'default',
                    defaultModel: 'anthropic/claude-sonnet-4-5',
                    maxRunning: 6,
                    maxTurns: 15,
                    answerTimeoutSeconds: 180,
                    retentionDays: 60,
                },
                connection: {
                    id: 'default',
                    provider: 'openrouter',
                    label: '',
                    baseUrl: '',
                    enabled: true,
                    modelsJson: JSON.stringify([
                        { id: 'anthropic/claude-sonnet-4-5', note: 'Default' },
                    ]),
                    contextWindow: null,
                    apiKey: 'sk-or-legacy',
                },
                backfillConnectionId: 'default',
            })
            expect(migrated).toBe(true)

            // Idempotent: a second call does nothing.
            expect(
                await store.migrateLegacy({
                    config: {
                        enabled: false,
                        defaultConnectionId: '',
                        defaultModel: '',
                        maxRunning: 1,
                        maxTurns: 1,
                        answerTimeoutSeconds: 10,
                        retentionDays: 1,
                    },
                })
            ).toBe(false)

            expect(await store.readConfig()).toMatchObject({
                enabled: true,
                defaultConnectionId: 'default',
                defaultModel: 'anthropic/claude-sonnet-4-5',
                maxRunning: 6,
            })
            expect(await store.readConnection('default')).toMatchObject({
                provider: 'openrouter',
                apiKey: 'sk-or-legacy',
                enabled: true,
            })
            expect(await conversations.read('ada', 'legacy-conv')).toMatchObject({
                connectionId: 'default',
                model: 'anthropic/claude-sonnet-4-5',
                reasoningLevel: null,
            })
            expect(
                await database.sql
                    .statement<{
                        connectionId: string
                        model: string
                        reasoningLevel: string | null
                    }>(
                        'select connection_id as "connectionId", model, reasoning_level as "reasoningLevel" from assistant_model_preferences where user_id = \'ada\''
                    )
                    .get()
            ).toEqual({
                connectionId: 'default',
                model: 'anthropic/claude-sonnet-4-5',
                reasoningLevel: null,
            })
            // Legacy row remains untouched for rollback safety.
            expect(await legacyStore.read()).toContain('sk-or-legacy')
        } finally {
            await closeTestDatabase(database)
        }
    })
})

for (const engine of testEngines)
    it(`new providers are allowed without losing a connection or its key on ${engine.name}`, async () => {
        const before = loadPortableMigrations().findIndex(
            migration => migration.name === 'assistant_providers'
        )
        const { database, close } = await engine.open()
        try {
            await runPortableMigrations(database, loadPortableMigrations().slice(0, before))
            const store = createAssistantConnectionsStore(database, testCipher())
            const connection = {
                label: 'Team',
                baseUrl: '',
                enabled: true,
                modelsJson: JSON.stringify([{ id: 'gpt-5' }]),
                contextWindow: 64_000,
            }
            await store.upsertConnection({
                ...connection,
                id: 'kept',
                provider: 'openai',
                apiKey: 'sk-kept',
            })
            const kept = await store.readConnection('kept')
            await runPortableMigrations(database)

            expect(await store.readConnection('kept')).toEqual(kept)
            expect(kept?.apiKey).toBe('sk-kept')
            for (const provider of [
                'opencode',
                'opencode-go',
                'mistral',
                'meta',
                'deepseek',
                'groq',
                'minimax',
                'moonshotai',
                'vercel-ai-gateway',
                'xai',
                'zai',
            ])
                await store.upsertConnection({ ...connection, id: provider, provider })
            expect((await store.readConnection('opencode-go'))?.provider).toBe('opencode-go')
        } finally {
            await close()
        }
    }, 20_000)
