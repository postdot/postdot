import { describe, expect, test } from 'bun:test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PostdotAuth } from '@postdot/auth'
import {
    createAssistantComposerStore,
    createAssistantConnectionsStore,
    createAssistantConversationStore,
    createAssistantUsageStore,
    createInstallationAssistantSettingsStore,
    createMediaGenerationStore,
    createSecretCipher,
    type AccessStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'

import { createAuthenticatedElysia } from '../../plugins/auth'
import { createComposerAssistService } from './composer-assist'
import { createAssistantRoutes } from './routes'
import { createAssistantRuntime, type AssistantRuntime } from './runtime'
import { createAssistantSettingsService, defaultAssistantLimits } from './settings'
import {
    AssistantBudgetError,
    checkAssistantBudget,
    sumAssistantEntryUsage,
    usageFromModelResponse,
} from './usage'
import { registerAssistantUsageRoutes } from './usage-routes'

const baseURL = 'http://localhost:3000'

function testCipher() {
    return createSecretCipher({
        domain: 'postdot.installation-assistant',
        keyId: 'test-v1',
        key: new Uint8Array(32).fill(5),
    })
}

async function openDatabase() {
    const opened = await openTestDatabase()
    const { database } = opened
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('ada', 'Ada', 'ada@postdot.local', 0, 1, 1),
                    ('grace', 'Grace', 'grace@postdot.local', 0, 1, 1)`
        )
        .run()
    const workspace = await seedTestWorkspace(database)
    await database.sql
        .statement(
            `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
             values ('project-1', 'Launch', 'UTC', ?1, 1, 1)`
        )
        .run(workspace)
    return opened
}

const spend = {
    userId: 'ada',
    source: 'chat' as const,
    provider: 'openai',
    model: 'gpt-5',
}

describe('assistant usage parsing', () => {
    test('sums usage from stored assistant messages and ignores missing usage', () => {
        const usage = sumAssistantEntryUsage([
            {
                kind: 'pi.message',
                model: [
                    {
                        role: 'assistant',
                        provider: 'openai',
                        model: 'gpt-5',
                        stopReason: 'toolUse',
                        usage: {
                            input: 100,
                            output: 20,
                            cacheRead: 5,
                            cacheWrite: 0,
                            totalTokens: 125,
                        },
                    },
                ],
            },
            { kind: 'pi.message', model: [{ role: 'user', content: 'hi' }] },
            {
                kind: 'pi.message',
                model: [
                    {
                        role: 'assistant',
                        provider: 'openai',
                        model: 'gpt-5',
                        stopReason: 'error',
                        usage: { input: 999, output: 999, totalTokens: 1998 },
                    },
                ],
            },
            {
                kind: 'pi.message',
                model: [
                    {
                        role: 'assistant',
                        provider: 'openai',
                        model: 'gpt-5',
                        stopReason: 'stop',
                        usage: { input: 50, output: 10 },
                    },
                ],
            },
        ])
        expect(usage).toEqual({
            inputTokens: 155,
            outputTokens: 30,
            totalTokens: 185,
            provider: 'openai',
            model: 'gpt-5',
            messages: 2,
        })
        expect(sumAssistantEntryUsage([]).messages).toBe(0)
        expect(usageFromModelResponse(undefined)).toEqual({
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
        })
        expect(usageFromModelResponse({ input: 'x' })).toEqual({
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
        })
    })
})

describe('assistant budget checks', () => {
    test('blocks a new turn once the monthly user cap is reached', async () => {
        const { database } = await openDatabase()
        try {
            const store = createAssistantUsageStore(database)
            await store.recordAssistantUsage({ ...spend, inputTokens: 600, outputTokens: 400 })
            await store.updateBudgetSettings({ monthlyUserTokenCap: 1000 })
            const error = await checkAssistantBudget(store, 'ada').catch(e => e)
            expect(error).toBeInstanceOf(AssistantBudgetError)
            expect((error as AssistantBudgetError).reason).toBe('monthly_user_cap')
            // Another person under no cap still passes.
            await expect(checkAssistantBudget(store, 'grace')).resolves.toBeUndefined()
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('blocks a new turn once the monthly installation cap is reached', async () => {
        const { database } = await openDatabase()
        try {
            const store = createAssistantUsageStore(database)
            await store.recordAssistantUsage({ ...spend, inputTokens: 100, outputTokens: 100 })
            await store.updateBudgetSettings({ monthlyInstallationTokenCap: 200 })
            const error = await checkAssistantBudget(store, 'grace').catch(e => e)
            expect(error).toBeInstanceOf(AssistantBudgetError)
            expect((error as AssistantBudgetError).reason).toBe('monthly_installation_cap')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('the kill switch blocks automations but not interactive chat', async () => {
        const { database } = await openDatabase()
        try {
            const store = createAssistantUsageStore(database)
            await store.updateBudgetSettings({ automationsPaused: true })
            const error = await checkAssistantBudget(store, 'ada', {
                source: 'automation',
            }).catch(e => e)
            expect(error).toBeInstanceOf(AssistantBudgetError)
            expect((error as AssistantBudgetError).reason).toBe('automations_paused')
            await expect(
                checkAssistantBudget(store, 'ada', { source: 'chat' })
            ).resolves.toBeUndefined()
        } finally {
            await closeTestDatabase(database)
        }
    })
})

describe('assistant usage routes', () => {
    async function openApp(admin: boolean, withGenerationStore = false) {
        const { database } = await openDatabase()
        const store = createAssistantUsageStore(database)
        const auth = {
            api: {
                getSession: async () => ({
                    user: {
                        id: admin ? 'ada' : 'grace',
                        name: 'Person',
                        email: 'person@postdot.local',
                        twoFactorEnabled: true,
                    },
                    session: { id: 'session-1' },
                }),
            },
        } as unknown as PostdotAuth
        const access = {
            isInstanceAdmin: async (userId: string) => admin && userId === 'ada',
        } as unknown as AccessStore
        const app = registerAssistantUsageRoutes(
            createAuthenticatedElysia(auth),
            access,
            store,
            withGenerationStore ? createMediaGenerationStore(database) : undefined
        )
        return { database, store, app }
    }

    test('administrators read usage and set caps; members get 403', async () => {
        const { database, store, app } = await openApp(true)
        try {
            await store.recordAssistantUsage({ ...spend, inputTokens: 30, outputTokens: 12 })
            const read = await app.handle(new Request(baseURL + '/api/settings/assistant/usage'))
            expect(read.status).toBe(200)
            const body = (await read.json()) as {
                installation: { totalTokens: number }
                perUser: { userId: string; name: string | null; totalTokens: number }[]
                budgets: {
                    monthlyUserTokenCap: number | null
                    monthlyImageGenerationCap: number | null
                }
            }
            expect(body.installation.totalTokens).toBe(42)
            expect(body.perUser).toEqual([
                expect.objectContaining({ userId: 'ada', name: 'Ada', totalTokens: 42 }),
            ])
            expect(body.budgets.monthlyUserTokenCap).toBeNull()
            expect(body.budgets.monthlyImageGenerationCap).toBeNull()

            const saved = await app.handle(
                new Request(baseURL + '/api/settings/assistant/usage/budgets', {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        monthlyUserTokenCap: 5000,
                        monthlyImageGenerationCap: 40,
                        automationsPaused: true,
                        botsPerPerson: 12,
                    }),
                })
            )
            expect(saved.status).toBe(200)
            const savedBody = (await saved.json()) as {
                budgets: {
                    monthlyUserTokenCap: number | null
                    monthlyImageGenerationCap: number | null
                    automationsPaused: boolean
                }
            }
            expect(savedBody.budgets).toMatchObject({
                monthlyUserTokenCap: 5000,
                monthlyImageGenerationCap: 40,
                automationsPaused: true,
                botsPerPerson: 12,
            })
            for (const botsPerPerson of [0, 51])
                expect(
                    (
                        await app.handle(
                            new Request(baseURL + '/api/settings/assistant/usage/budgets', {
                                method: 'PUT',
                                headers: { 'content-type': 'application/json' },
                                body: JSON.stringify({ botsPerPerson }),
                            })
                        )
                    ).status
                ).toBe(422)
        } finally {
            await closeTestDatabase(database)
        }

        const member = await openApp(false)
        try {
            const refused = await member.app.handle(
                new Request(baseURL + '/api/settings/assistant/usage')
            )
            expect(refused.status).toBe(403)
            const refusedPut = await member.app.handle(
                new Request(baseURL + '/api/settings/assistant/usage/budgets', {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ monthlyUserTokenCap: 1 }),
                })
            )
            expect(refusedPut.status).toBe(403)
        } finally {
            await closeTestDatabase(member.database)
        }
    })

    test('reports the monthly image generation count only when the generation store is wired', async () => {
        const unwired = await openApp(true)
        try {
            const response = await unwired.app.handle(
                new Request(baseURL + '/api/settings/assistant/usage')
            )
            const body = (await response.json()) as { monthlyImageGenerationCount?: number }
            expect(body.monthlyImageGenerationCount).toBeUndefined()
        } finally {
            await closeTestDatabase(unwired.database)
        }

        const { database, app } = await openApp(true, true)
        try {
            const jobs = createMediaGenerationStore(database)
            const reserved = await jobs.reserveImageJob({
                projectId: 'project-1',
                prompt: 'A red kite',
                idempotencyKey: 'call-image-1',
                leaseOwner: 'usage-test',
                at: Date.now(),
                leaseExpiresAt: Date.now() + 60_000,
            })
            expect(reserved.kind).toBe('reserved')
            const response = await app.handle(
                new Request(baseURL + '/api/settings/assistant/usage')
            )
            expect(response.status).toBe(200)
            const body = (await response.json()) as { monthlyImageGenerationCount?: number }
            expect(body.monthlyImageGenerationCount).toBe(1)
        } finally {
            await closeTestDatabase(database)
        }
    })
})

describe('assistant turn enforcement and metering', () => {
    test('a turn over the monthly user cap is refused before the model runs', async () => {
        const { database } = await openDatabase()
        const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-budget-'))
        const usage = createAssistantUsageStore(database)
        await usage.updateBudgetSettings({ monthlyUserTokenCap: 10 })
        await usage.recordAssistantUsage({ ...spend, inputTokens: 9, outputTokens: 9 })
        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    defaultConnectionId: 'local',
                    defaultModel: 'fast',
                    connections: [
                        {
                            id: 'local',
                            provider: 'openai-compatible',
                            label: 'Local',
                            baseUrl: 'http://127.0.0.1:1/v1',
                            models: [{ id: 'fast' }],
                            contextWindow: null,
                        },
                    ],
                    limits: defaultAssistantLimits,
                }),
            },
            conversations: createAssistantConversationStore(database),
            usage,
            directory,
            origin: 'http://localhost',
            dispatch: async () => new Response(null, { status: 404 }),
            credentials: {
                ensure: async () => 'fixture-key',
                stored: async () => 'fixture-key',
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
        })
        try {
            const conversation = await runtime.create('ada')
            const error = await runtime.send('ada', conversation.id, 'hello').catch(e => e)
            expect(error).toBeInstanceOf(AssistantBudgetError)
            expect((error as AssistantBudgetError).reason).toBe('monthly_user_cap')
        } finally {
            await runtime.close().catch(() => undefined)
            await closeTestDatabase(database)
        }
    })

    test('the conversation route answers 429 budget-exceeded, never a raw error', async () => {
        const auth = {
            api: { getSession: async () => ({ user: { id: 'ada' } }) },
        } as unknown as PostdotAuth
        const runtime = {
            healthy: () => true,
            enabled: () => true,
            get: async () => ({ id: 'conv-1' }),
            list: async () => [{ id: 'conv-1' }],
            send: async () => {
                throw new AssistantBudgetError(
                    'monthly_user_cap',
                    'Your assistant budget for this month is used up.'
                )
            },
        } as unknown as AssistantRuntime
        const app = createAssistantRoutes({ auth, runtime })
        const response = await app.handle(
            new Request(baseURL + '/api/assistant/messages?conversationId=conv-1', {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie: 'session=test' },
                body: JSON.stringify({ text: 'hello' }),
            })
        )
        expect(response.status).toBe(429)
        expect(await response.json()).toMatchObject({
            error: { code: 'assistant_budget_exceeded' },
        })
    })

    test('composer assist records the provider usage after a proposal', async () => {
        const { database } = await openDatabase()
        try {
            const cipher = testCipher()
            const settings = await createAssistantSettingsService({
                connectionsStore: createAssistantConnectionsStore(database, cipher),
                legacyStore: createInstallationAssistantSettingsStore(database, cipher),
                initial: {
                    provider: 'openai-compatible',
                    baseUrl: 'http://localhost:11434/v1',
                    model: 'fixture-model',
                    apiKey: 'fixture-key',
                },
            })
            const composerStore = createAssistantComposerStore(database, { now: () => 1000 })
            await composerStore.writeEnabled(true)
            const usage = createAssistantUsageStore(database)
            const service = createComposerAssistService({
                settings,
                store: composerStore,
                usage,
                access: {
                    canAccessProject: async () => true,
                    isInstanceAdmin: async () => false,
                },
                channels: async () => [],
                complete: async () => ({
                    text: 'proposed text',
                    usage: { input: 40, output: 15, totalTokens: 55 },
                }),
            })
            const proposal = await service.propose('ada', {
                action: 'improve',
                projectId: 'project-1',
                scope: { kind: 'shared' },
                field: 'body',
                text: 'hello world',
            })
            expect(proposal.kind).toBe('single')
            const summary = await usage.getAssistantUsageSummary({ userId: 'ada' })
            expect(summary.user).toMatchObject({
                inputTokens: 40,
                outputTokens: 15,
                totalTokens: 55,
                events: 1,
            })

            // Over the cap, the next proposal never reaches the model.
            await usage.updateBudgetSettings({ monthlyUserTokenCap: 55 })
            const error = await service
                .propose('ada', {
                    action: 'improve',
                    projectId: 'project-1',
                    scope: { kind: 'shared' },
                    field: 'body',
                    text: 'hello world',
                })
                .catch(e => e)
            expect(error).toBeInstanceOf(AssistantBudgetError)
            expect((error as AssistantBudgetError).reason).toBe('monthly_user_cap')
        } finally {
            await closeTestDatabase(database)
        }
    })
})
