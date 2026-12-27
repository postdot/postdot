// cspell:ignore opencode
import { afterEach, describe, expect, test } from 'bun:test'

import type { PostdotAuth } from '@postdot/auth'
import {
    createAssistantConnectionsStore,
    createInstallationAssistantSettingsStore,
    createSecretCipher,
    type AccessStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createAuthenticatedElysia } from '../../plugins/auth'
import { createAssistantSettingsService, defaultAssistantLimits } from './settings'
import { registerAssistantSettingsRoutes } from './settings-routes'

const baseURL = 'http://localhost:3000'

async function openApp() {
    const { database } = await openTestDatabase()
    const cipher = createSecretCipher({
        domain: 'postdot.installation-assistant',
        keyId: 'test-v1',
        key: new Uint8Array(32).fill(5),
    })
    const service = await createAssistantSettingsService({
        connectionsStore: createAssistantConnectionsStore(database, cipher),
        legacyStore: createInstallationAssistantSettingsStore(database, cipher),
    })
    const auth = {
        api: {
            getSession: async () => ({
                user: {
                    id: 'admin-1',
                    name: 'Admin',
                    email: 'admin@postdot.local',
                    twoFactorEnabled: true,
                },
                session: { id: 'session-1' },
            }),
        },
    } as unknown as PostdotAuth
    const access = {
        isInstanceAdmin: async () => true,
    } as unknown as AccessStore
    const app = registerAssistantSettingsRoutes(createAuthenticatedElysia(auth), access, service)
    return { database, app }
}

function putAssistantSettings(body: unknown) {
    return new Request(baseURL + '/api/settings/assistant', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    })
}

const realFetch = globalThis.fetch
afterEach(() => {
    globalThis.fetch = realFetch
})

describe('assistant settings routes', () => {
    test('a free model that OpenCode keeps for itself is refused before anything is saved', async () => {
        const { database, app } = await openApp()
        const price = (dollars: number) => ({
            text: { input: { price: dollars }, output: { price: dollars } },
        })
        globalThis.fetch = (async () =>
            Response.json({
                data: [
                    { id: 'big-pickle', type: 'chat', cost: price(0) },
                    {
                        id: 'no-tools-1',
                        type: 'chat',
                        cost: price(2),
                        capabilities: { tools: { supported: false } },
                    },
                    { id: 'gpt-6.2-sol', type: 'chat', cost: price(2) },
                ],
            })) as unknown as typeof fetch
        const add = (model: string) =>
            app.handle(
                new Request(baseURL + '/api/settings/assistant/connections', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        provider: 'opencode',
                        apiKey: 'oc_sk_test',
                        models: [{ id: model }],
                    }),
                })
            )
        try {
            const offered = await app.handle(
                new Request(baseURL + '/api/settings/assistant/models?provider=opencode')
            )
            expect(await offered.json()).toMatchObject({
                models: [{ id: 'gpt-6.2-sol', price: { input: 2, output: 2 } }],
            })
            const refused = await add('big-pickle')
            expect(refused.status).toBe(400)
            expect(await refused.json()).toMatchObject({
                error: { code: 'assistant_refused_model' },
            })
            expect((await add('no-tools-1')).status).toBe(400)
            const listed = await app.handle(
                new Request(baseURL + '/api/settings/assistant/connections')
            )
            expect(await listed.json()).toMatchObject({ connections: [] })
            expect((await add('gpt-6.2-sol')).status).toBe(201)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('enabling the assistant with no provider connection answers 400, never 422', async () => {
        const { database, app } = await openApp()
        try {
            const response = await app.handle(
                putAssistantSettings({ enabled: true, limits: defaultAssistantLimits })
            )
            expect(response.status).toBe(400)
            const body = (await response.json()) as {
                error: { code: string; message: string }
            }
            expect(body.error.code).toBe('assistant_missing_fields')
            expect(typeof body.error.message).toBe('string')
            expect(body.error.message.length).toBeGreaterThan(0)
            expect(body.error.message).toContain('provider')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('creating a connection with an invalid server address answers 400 with a message', async () => {
        const { database, app } = await openApp()
        try {
            const response = await app.handle(
                new Request(baseURL + '/api/settings/assistant/connections', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        provider: 'openai-compatible',
                        baseUrl: 'not-a-url',
                        enabled: true,
                        models: [{ id: 'qwen3:8b' }],
                    }),
                })
            )
            expect(response.status).toBe(400)
            const body = (await response.json()) as {
                error: { code: string; message: string }
            }
            expect(body.error.code).toBe('assistant_invalid_base_url')
            expect(typeof body.error.message).toBe('string')
            expect(body.error.message.length).toBeGreaterThan(0)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
