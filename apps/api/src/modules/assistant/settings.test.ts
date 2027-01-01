import { describe, expect, test } from 'bun:test'

import {
    createAssistantConnectionsStore,
    createAssistantConversationStore,
    createAssistantUsageStore,
    createInstallationAssistantSettingsStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { Value } from 'typebox/value'

import {
    AssistantSettingsError,
    assistantSettingsInputSchema,
    createAssistantSettingsService,
    defaultAssistantLimits,
    resolveAssistantSelection,
    type AssistantConnectionCreateInput,
} from './settings'

function testCipher() {
    return createSecretCipher({
        domain: 'postdot.installation-assistant',
        keyId: 'test-v1',
        key: new Uint8Array(32).fill(5),
    })
}

async function openService(
    options: {
        readonly initial?: Parameters<typeof createAssistantSettingsService>[0]['initial']
        readonly onChange?: () => void
        readonly now?: () => number
        readonly seedLegacy?: object
    } = {}
) {
    const { database } = await openTestDatabase()
    const cipher = testCipher()
    const connectionsStore = createAssistantConnectionsStore(database, cipher)
    const legacyStore = createInstallationAssistantSettingsStore(database, cipher)
    const conversations = createAssistantConversationStore(database)
    if (options.seedLegacy !== undefined) {
        await legacyStore.write(JSON.stringify(options.seedLegacy))
    }
    const service = await createAssistantSettingsService({
        connectionsStore,
        legacyStore,
        ...(options.initial === undefined ? {} : { initial: options.initial }),
        ...(options.onChange === undefined ? {} : { onChange: options.onChange }),
        ...(options.now === undefined ? {} : { now: options.now }),
    })
    return { database, cipher, connectionsStore, legacyStore, conversations, service }
}

const ollamaConnection = {
    provider: 'openai-compatible' as const,
    label: 'Ollama',
    baseUrl: 'http://ollama:11434/v1',
    enabled: true,
    models: [{ id: 'qwen3:8b' }],
    contextWindow: 32_000,
} satisfies AssistantConnectionCreateInput

describe('assistant settings', () => {
    test('is off with nothing configured', async () => {
        const { database, service } = await openService()
        try {
            expect(service.current()).toBeUndefined()
            expect(await service.view()).toMatchObject({
                enabled: false,
                source: 'none',
                hasApiKey: false,
                connections: [],
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('uses the deployment provider until settings are saved', async () => {
        const { database, service } = await openService({
            initial: {
                provider: 'openrouter',
                model: 'google/gemma-4-31b-it:free',
                apiKey: 'sk-or',
            },
        })
        try {
            expect(await service.view()).toMatchObject({
                enabled: true,
                provider: 'openrouter',
                defaultConnectionId: 'deployment',
                defaultModel: 'google/gemma-4-31b-it:free',
                source: 'deployment',
                hasApiKey: true,
                connections: [
                    {
                        id: 'deployment',
                        provider: 'openrouter',
                        enabled: true,
                        hasApiKey: true,
                    },
                ],
            })
            expect(service.current()?.connections[0]?.apiKey).toBe('sk-or')

            await service.save({ enabled: false, limits: defaultAssistantLimits })
            expect((await service.view()).source).toBe('database')
            expect(service.current()).toBeUndefined()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('a budget saved first does not turn off an Assistant set by the environment', async () => {
        const initial = { provider: 'openrouter', model: 'gpt-5', apiKey: 'sk-or-env' } as const
        const { database, connectionsStore, service } = await openService({ initial })
        try {
            await service.keepEffective()
            await createAssistantUsageStore(database).updateBudgetSettings({
                automationsPaused: true,
            })
            const restarted = await createAssistantSettingsService({ connectionsStore, initial })
            expect(restarted.current()).toMatchObject({
                defaultConnectionId: 'deployment',
                defaultModel: 'gpt-5',
            })
            expect(restarted.current()?.connections[0]?.apiKey).toBe('sk-or-env')

            await service.save({ enabled: false, limits: defaultAssistantLimits })
            await service.keepEffective()
            expect(service.current()).toBeUndefined()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('backfills legacy conversations and preferences when materializing the deployment seed', async () => {
        const { database, conversations, service } = await openService({
            initial: {
                provider: 'openrouter',
                model: 'gpt-5',
                apiKey: 'sk-or-env',
            },
        })
        try {
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
                )
                .run('ada', 'ada@postdot.test')
            await conversations.create('ada', 'env-conv', 'gpt-5', 100)
            await database.sql
                .statement(
                    "insert into assistant_model_preferences (user_id, connection_id, model, reasoning_level) values ('ada', '', 'gpt-5', null)"
                )
                .run()

            // First write materializes 'deployment' alongside a second connection offering the same model ID.
            await service.createConnection({
                provider: 'openai',
                label: 'OpenAI',
                models: [{ id: 'gpt-5' }],
                apiKey: 'sk-openai',
            })

            const updatedConv = await conversations.read('ada', 'env-conv')
            expect(updatedConv?.connectionId).toBe('deployment')

            const pref = await database.sql
                .statement<{ connectionId: string }>(
                    'select connection_id as "connectionId" from assistant_model_preferences where user_id = \'ada\''
                )
                .get()
            expect(pref?.connectionId).toBe('deployment')

            const listed = await service.listConnections()
            expect(
                listed.connections.find(item => item.id === 'deployment')?.conversationCount
            ).toBe(1)

            const resolved = resolveAssistantSelection(
                service.current()!,
                updatedConv!.connectionId,
                updatedConv!.model
            )
            expect(resolved?.connectionId).toBe('deployment')

            const removed = await service.deleteConnection('deployment')
            expect(removed.affectedConversations).toBe(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('manages multiple provider connections, defaults, conversation counts and key/origin binding', async () => {
        let changes = 0
        const { database, conversations, service } = await openService({
            onChange: () => changes++,
        })
        try {
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
                )
                .run('ada', 'ada@postdot.test')

            const first = await service.createConnection({
                provider: 'openai',
                label: 'OpenAI team',
                models: [
                    { id: 'gpt-5', note: 'Deep reasoning' },
                    { id: 'gpt-5-mini', note: 'Fast' },
                ],
                apiKey: 'sk-openai-secret',
                defaultModel: 'gpt-5',
            })
            const second = await service.createConnection({
                provider: 'openai-compatible',
                label: 'Local Ollama',
                baseUrl: 'http://ollama:11434/v1',
                models: [{ id: 'qwen3:8b' }],
                apiKey: 'local-token-1',
            })
            await service.save({
                enabled: true,
                defaultConnectionId: first.connection.id,
                defaultModel: 'gpt-5',
                limits: defaultAssistantLimits,
            })

            const view = await service.view()
            expect(JSON.stringify(view)).not.toContain('sk-openai-secret')
            expect(JSON.stringify(view)).not.toContain('local-token-1')
            expect(view.connections).toHaveLength(2)
            expect(view.defaultConnectionId).toBe(first.connection.id)
            expect(view.defaultModel).toBe('gpt-5')

            // Per-connection AI-725 key/origin binding on test candidates:
            // Same provider and same origin keeps that connection's key.
            expect(
                service.candidateConnection({
                    connectionId: first.connection.id,
                    provider: 'openai',
                    model: 'gpt-5-mini',
                }).apiKey
            ).toBe('sk-openai-secret')
            expect(
                service.candidateConnection({
                    connectionId: second.connection.id,
                    provider: 'openai-compatible',
                    baseUrl: 'http://ollama:11434/v1/extra',
                    model: 'qwen3:8b',
                }).apiKey
            ).toBe('local-token-1')
            // Different origin drops the stored key.
            expect(
                service.candidateConnection({
                    connectionId: second.connection.id,
                    provider: 'openai-compatible',
                    baseUrl: 'http://other-host:11434/v1',
                    model: 'qwen3:8b',
                }).apiKey
            ).toBeUndefined()
            // Different provider drops the stored key (missing_api_key for hosted provider).
            expect(() =>
                service.candidateConnection({
                    connectionId: first.connection.id,
                    provider: 'anthropic',
                    model: 'claude-sonnet-4-5',
                })
            ).toThrow(AssistantSettingsError)
            // New connection test without connectionId never borrows another connection's key.
            expect(() =>
                service.candidateConnection({
                    provider: 'openai',
                    model: 'gpt-5',
                })
            ).toThrow(AssistantSettingsError)

            // Updating same connection keeps key when omitted and drops it on origin change.
            await service.updateConnection(second.connection.id, {
                provider: 'openai-compatible',
                label: 'Local Ollama',
                baseUrl: 'http://ollama:11434/v1',
                enabled: true,
                models: [{ id: 'qwen3:8b' }, { id: 'llama3.3' }],
            })
            expect(
                service.current()?.connections.find(item => item.id === second.connection.id)
                    ?.apiKey
            ).toBe('local-token-1')

            await service.updateConnection(second.connection.id, {
                provider: 'openai-compatible',
                label: 'Other Ollama',
                baseUrl: 'http://ollama-2:11434/v1',
                enabled: true,
                models: [{ id: 'qwen3:8b' }],
            })
            expect(
                service.current()?.connections.find(item => item.id === second.connection.id)
                    ?.apiKey
            ).toBeUndefined()

            // Conversation count is reported per connection and on deletion.
            await conversations.create('ada', 'c1', 'gpt-5', 100, first.connection.id, 'high')
            await conversations.create('ada', 'c2', 'qwen3:8b', 200, second.connection.id, null)
            const listed = await service.listConnections()
            expect(
                listed.connections.find(c => c.id === first.connection.id)?.conversationCount
            ).toBe(1)

            // Deleting the default connection falls back to the remaining enabled connection.
            const deleted = await service.deleteConnection(first.connection.id)
            expect(deleted.affectedConversations).toBe(1)
            expect(deleted.settings.defaultConnectionId).toBe(second.connection.id)
            expect(deleted.settings.defaultModel).toBe('qwen3:8b')
            expect(changes).toBeGreaterThanOrEqual(5)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('migrates a legacy single-provider configuration automatically without data loss', async () => {
        const { database } = await openTestDatabase()
        try {
            const cipher = testCipher()
            const connectionsStore = createAssistantConnectionsStore(database, cipher)
            const legacyStore = createInstallationAssistantSettingsStore(database, cipher)
            const conversations = createAssistantConversationStore(database)
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
                )
                .run('ada', 'ada@postdot.test')

            await legacyStore.write(
                JSON.stringify({
                    enabled: true,
                    provider: 'anthropic',
                    baseUrl: '',
                    model: 'claude-sonnet-4-5',
                    models: [
                        { id: 'claude-sonnet-4-5', note: 'Editorial' },
                        { id: 'claude-haiku-4-5', note: 'Fast' },
                    ],
                    contextWindow: 128_000,
                    limits: {
                        maxRunning: 6,
                        maxTurns: 14,
                        answerTimeoutSeconds: 150,
                        retentionDays: 45,
                    },
                    apiKey: 'sk-ant-legacy',
                })
            )
            await conversations.create('ada', 'conv-legacy', 'claude-haiku-4-5', 100)

            const service = await createAssistantSettingsService({
                connectionsStore,
                legacyStore,
            })

            const view = await service.view()
            expect(view).toMatchObject({
                enabled: true,
                source: 'database',
                defaultConnectionId: 'default',
                defaultModel: 'claude-sonnet-4-5',
                provider: 'anthropic',
                model: 'claude-sonnet-4-5',
                hasApiKey: true,
                limits: {
                    maxRunning: 6,
                    maxTurns: 14,
                    answerTimeoutSeconds: 150,
                    retentionDays: 45,
                },
            })
            expect(view.connections).toHaveLength(1)
            expect(view.connections[0]).toMatchObject({
                id: 'default',
                provider: 'anthropic',
                enabled: true,
                contextWindow: 128_000,
                hasApiKey: true,
                conversationCount: 1,
            })
            expect(service.current()?.connections[0]?.apiKey).toBe('sk-ant-legacy')
            expect(await conversations.read('ada', 'conv-legacy')).toMatchObject({
                connectionId: 'default',
                model: 'claude-haiku-4-5',
            })
            // Legacy table kept intact for rollback safety.
            expect(await legacyStore.read()).toContain('sk-ant-legacy')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('keeps the legacy settings row in sync with default and removes it on deletion', async () => {
        const { database, legacyStore, service } = await openService({
            seedLegacy: {
                enabled: true,
                provider: 'anthropic',
                baseUrl: '',
                model: 'claude-sonnet-4-5',
                models: [{ id: 'claude-sonnet-4-5' }],
                contextWindow: 128_000,
                limits: defaultAssistantLimits,
                apiKey: 'sk-ant-old',
            },
        })
        try {
            // Rotating the key on default replaces the old key in the legacy row.
            await service.updateConnection('default', {
                provider: 'openai',
                label: 'Primary',
                enabled: true,
                models: [{ id: 'gpt-5' }],
                contextWindow: 64_000,
                apiKey: 'sk-openai-rotated',
            })
            const afterRotate = await legacyStore.read()
            expect(afterRotate).not.toBeNull()
            expect(afterRotate).not.toContain('sk-ant-old')
            expect(JSON.parse(afterRotate!)).toMatchObject({
                provider: 'openai',
                model: 'gpt-5',
                contextWindow: 64_000,
                apiKey: 'sk-openai-rotated',
            })

            // Removing the key from default clears it from the legacy row.
            await service.updateConnection('default', {
                provider: 'openai-compatible',
                label: 'Local',
                baseUrl: 'http://ollama:11434/v1',
                enabled: true,
                models: [{ id: 'qwen3:8b' }],
                apiKey: null,
            })
            const afterClear = await legacyStore.read()
            expect(afterClear).not.toBeNull()
            expect(afterClear).not.toContain('sk-openai-rotated')
            expect(JSON.parse(afterClear!)).toMatchObject({
                provider: 'openai-compatible',
                baseUrl: 'http://ollama:11434/v1',
                model: 'qwen3:8b',
            })
            expect(JSON.parse(afterClear!).apiKey).toBeUndefined()

            // Deleting default removes the legacy row completely.
            await service.deleteConnection('default')
            expect(await legacyStore.read()).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('rejects removed legacy single-provider fields in assistantSettingsInputSchema', () => {
        const base = {
            enabled: true,
            defaultConnectionId: 'conn-1',
            defaultModel: 'gpt-5',
            limits: defaultAssistantLimits,
        }
        expect(Value.Check(assistantSettingsInputSchema, base)).toBe(true)
        for (const legacyField of [
            { provider: 'openai' },
            { baseUrl: 'http://ollama:11434/v1' },
            { model: 'gpt-5' },
            { models: [{ id: 'gpt-5' }] },
            { contextWindow: 32_000 },
            { apiKey: 'sk-test' },
        ]) {
            expect(Value.Check(assistantSettingsInputSchema, { ...base, ...legacyField })).toBe(
                false
            )
        }
    })

    test('creating a connection after deleting default uses a fresh UUID instead of reusing default', async () => {
        const { database, conversations, service } = await openService({
            seedLegacy: {
                enabled: true,
                provider: 'anthropic',
                baseUrl: '',
                model: 'shared-model',
                models: [{ id: 'shared-model' }],
                contextWindow: null,
                limits: defaultAssistantLimits,
                apiKey: 'sk-ant',
            },
        })
        try {
            await database.sql
                .statement(
                    'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
                )
                .run('ada', 'ada@postdot.test')
            await conversations.create('ada', 'old-conv', 'shared-model', 100, 'default', null)

            await service.deleteConnection('default')

            const created = await service.createConnection({
                provider: 'openai-compatible',
                label: 'Local',
                baseUrl: 'http://ollama:11434/v1',
                models: [{ id: 'shared-model' }],
                defaultModel: 'shared-model',
            })
            const view = await service.save({
                enabled: true,
                defaultConnectionId: created.connection.id,
                defaultModel: 'shared-model',
                limits: defaultAssistantLimits,
            })

            expect(view.connections).toHaveLength(1)
            expect(view.defaultConnectionId).not.toBe('default')
            expect(view.connections[0]?.id).not.toBe('default')
            expect(view.connections[0]?.conversationCount).toBe(0)
            // Old conversation bound to 'default' must not silently rebind to the new provider.
            expect(
                resolveAssistantSelection(service.current()!, 'default', 'shared-model')
            ).toBeUndefined()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('stale cache cannot resurrect a connection deleted by another server', async () => {
        const { database, connectionsStore, legacyStore, service: serverA } = await openService()
        try {
            const created = await serverA.createConnection({
                provider: 'openai',
                label: 'OpenAI',
                models: [{ id: 'gpt-5' }],
                apiKey: 'sk-openai',
            })
            const serverB = await createAssistantSettingsService({
                connectionsStore,
                legacyStore,
            })

            await serverA.deleteConnection(created.connection.id)

            // serverB still has the deleted connection cached; updating it must fail and not re-insert it.
            let caught: unknown
            try {
                await serverB.updateConnection(created.connection.id, {
                    provider: 'openai',
                    label: 'Resurrected',
                    enabled: true,
                    models: [{ id: 'gpt-5' }],
                })
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(AssistantSettingsError)
            expect((caught as AssistantSettingsError).reason).toBe('connection_missing')
            expect(await connectionsStore.readConnection(created.connection.id)).toBeNull()
            expect((await serverB.listConnections()).connections).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('concurrent legacy migration from two services leaves one connection and one key', async () => {
        const { database } = await openTestDatabase()
        try {
            const cipher = testCipher()
            const connectionsStore = createAssistantConnectionsStore(database, cipher)
            const legacyStore = createInstallationAssistantSettingsStore(database, cipher)
            await legacyStore.write(
                JSON.stringify({
                    enabled: true,
                    provider: 'anthropic',
                    baseUrl: '',
                    model: 'claude-sonnet-4-5',
                    models: [{ id: 'claude-sonnet-4-5' }],
                    contextWindow: 128_000,
                    limits: defaultAssistantLimits,
                    apiKey: 'sk-ant-concurrent',
                })
            )

            const [serviceA, serviceB] = await Promise.all([
                createAssistantSettingsService({ connectionsStore, legacyStore }),
                createAssistantSettingsService({ connectionsStore, legacyStore }),
            ])

            const stored = await connectionsStore.listConnections()
            expect(stored).toHaveLength(1)
            expect(stored[0]).toMatchObject({
                id: 'default',
                provider: 'anthropic',
                apiKey: 'sk-ant-concurrent',
            })
            expect((await serviceA.listConnections()).connections).toHaveLength(1)
            expect((await serviceB.listConnections()).connections).toHaveLength(1)
            expect(serviceA.current()?.connections[0]?.apiKey).toBe('sk-ant-concurrent')
            expect(serviceB.current()?.connections[0]?.apiKey).toBe('sk-ant-concurrent')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('a service with two platforms takes only their addresses, and a key stays with its own', async () => {
        const { database, service, connectionsStore } = await openService()
        const china = 'https://api.moonshot.cn/v1'
        const kimi = {
            provider: 'moonshotai' as const,
            enabled: true,
            models: [{ id: 'kimi-k3' }],
        }
        try {
            for (const baseUrl of [
                'https://elsewhere.test/v1',
                'https://api.minimaxi.com/anthropic',
            ])
                await expect(
                    service.createConnection({ ...kimi, baseUrl, apiKey: 'sk-kimi' })
                ).rejects.toMatchObject({ reason: 'invalid_base_url' })
            const created = await service.createConnection({
                ...kimi,
                baseUrl: 'https://api.moonshot.ai/v1/',
                apiKey: 'sk-kimi',
            })
            const id = created.connection.id
            expect(created.connection.baseUrl).toBe('')
            await expect(
                service.updateConnection(id, { ...kimi, baseUrl: china })
            ).rejects.toMatchObject({ reason: 'missing_api_key' })
            await service.updateConnection(id, { ...kimi, baseUrl: china, apiKey: 'sk-cn' })
            expect(await connectionsStore.readConnection(id)).toMatchObject({
                baseUrl: china,
                apiKey: 'sk-cn',
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('validates server addresses and required fields on connections', async () => {
        const { database, service } = await openService()
        try {
            const reason = async (input: AssistantConnectionCreateInput) => {
                try {
                    await service.createConnection(input)
                    return 'saved'
                } catch (error) {
                    return error instanceof AssistantSettingsError ? error.reason : 'other'
                }
            }
            expect(await reason({ ...ollamaConnection, models: [] })).toBe('missing_fields')
            expect(await reason({ ...ollamaConnection, baseUrl: 'ollama:11434' })).toBe(
                'invalid_base_url'
            )
            expect(
                await reason({ ...ollamaConnection, baseUrl: 'http://user:pass@ollama:11434/v1' })
            ).toBe('invalid_base_url')
            expect(
                await reason({ ...ollamaConnection, baseUrl: 'http://ollama:11434/v1?x=1' })
            ).toBe('invalid_base_url')
            expect(
                await reason({ ...ollamaConnection, baseUrl: 'http://ollama:11434/v1#frag' })
            ).toBe('invalid_base_url')
            expect(
                await reason({ ...ollamaConnection, baseUrl: 'http://169.254.169.254/v1' })
            ).toBe('invalid_base_url')
            expect(await reason({ ...ollamaConnection, baseUrl: 'http://169.254.1.2/v1' })).toBe(
                'invalid_base_url'
            )
            expect(
                await reason({ ...ollamaConnection, baseUrl: 'http://[::ffff:169.254.1.2]/v1' })
            ).toBe('invalid_base_url')
            expect(await reason({ ...ollamaConnection, baseUrl: 'http://[fe80::1]/v1' })).toBe(
                'invalid_base_url'
            )
            expect(await reason({ ...ollamaConnection, baseUrl: 'http://[febf::1]/v1' })).toBe(
                'invalid_base_url'
            )
            expect(
                await reason({
                    ...ollamaConnection,
                    baseUrl: 'http://metadata.google.internal./v1',
                })
            ).toBe('invalid_base_url')
            expect(await reason({ ...ollamaConnection, baseUrl: 'http://metadata.goog./v1' })).toBe(
                'invalid_base_url'
            )
            expect(
                await reason({ ...ollamaConnection, provider: 'openai', models: [{ id: 'gpt-5' }] })
            ).toBe('missing_api_key')
            expect(await reason({ ...ollamaConnection, enabled: false, models: [] })).toBe('saved')
        } finally {
            await closeTestDatabase(database)
        }
    })
})
