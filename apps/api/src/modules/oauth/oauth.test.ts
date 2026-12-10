import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAssistantConnectionsStore,
    createNotificationStore,
    createOAuthStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createAssistantSettingsService } from '../assistant/settings'
import { createPublisherRuntime } from '../publishers/runtime'
import { sha256Hex } from './crypto'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const redirectUri = 'http://localhost:9999/callback'
const verifier = `verifier-${'a'.repeat(50)}`

function challengeFor(value: string): string {
    return createHash('sha256').update(value, 'ascii').digest('base64url')
}

async function createFixture() {
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test-v1',
    })
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, { baseURL, secret, access, allowAdditionalSignups: true })
    const assistantSettings = await createAssistantSettingsService({
        connectionsStore: createAssistantConnectionsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-assistant',
                keyId: 'test-v1',
                key: new Uint8Array(32).fill(7),
            })
        ),
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
        notifications: createNotificationStore(database, { now: () => now + 1_000 }),
        accountOrigins: ['http://localhost:5173'],
        assistant: {
            settings: assistantSettings,
            people: {} as never,
            directory: 'assistant',
            origin: baseURL,
            conversations: false,
        },
    })
    return { app, database }
}

type FixtureApp = ReturnType<typeof createApp>

async function setup() {
    const fixture = await createFixture()
    const signUp = await fixture.app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email: 'agent@postdot.local',
                name: 'Agent Owner',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    const cookie = signUp.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
    const json = (path: string, body?: unknown, init: RequestInit = {}) =>
        fixture.app.handle(
            new Request(`${baseURL}${path}`, {
                method: 'POST',
                ...init,
                headers: { 'content-type': 'application/json', cookie },
                body: body === undefined ? undefined : JSON.stringify(body),
            })
        )
    const projectResponse = await json('/api/projects', { name: 'Editorial' })
    const project = ((await projectResponse.json()) as { project: { id: string } }).project.id
    return { ...fixture, cookie, json, project }
}

async function registerClient(app: FixtureApp): Promise<string> {
    const response = await app.handle(
        new Request(`${baseURL}/oauth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                client_name: 'Claude Test',
                redirect_uris: [redirectUri],
                grant_types: ['authorization_code', 'refresh_token'],
                response_types: ['code'],
                token_endpoint_auth_method: 'none',
            }),
        })
    )
    expect(response.status).toBe(201)
    const body = (await response.json()) as { client_id: string }
    return body.client_id
}

async function authorize(
    app: FixtureApp,
    clientId: string,
    options: { scope?: string; method?: string; redirect?: string } = {}
): Promise<Response> {
    const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: options.redirect ?? redirectUri,
        response_type: 'code',
        state: 'state-123',
        code_challenge: challengeFor(verifier),
        code_challenge_method: options.method ?? 'S256',
        ...(options.scope === undefined ? {} : { scope: options.scope }),
    })
    return app.handle(new Request(`${baseURL}/oauth/authorize?${query}`))
}

async function tokenRequest(app: FixtureApp, form: Record<string, string>): Promise<Response> {
    return app.handle(
        new Request(`${baseURL}/oauth/token`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(form).toString(),
        })
    )
}

async function bearerGet(app: FixtureApp, path: string, token: string): Promise<Response> {
    return app.handle(
        new Request(`${baseURL}${path}`, { headers: { authorization: `Bearer ${token}` } })
    )
}

async function approveConsent(
    fixture: Awaited<ReturnType<typeof setup>>,
    requestId: string,
    body: { projectIds: string[]; capabilities: string[] }
): Promise<Response> {
    return fixture.app.handle(
        new Request(`${baseURL}/api/oauth/authorize/${requestId}/approve`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: fixture.cookie },
            body: JSON.stringify(body),
        })
    )
}

async function completeCodeFlow(fixture: Awaited<ReturnType<typeof setup>>) {
    const clientId = await registerClient(fixture.app)
    const authorizeResponse = await authorize(fixture.app, clientId, {
        scope: 'project:read publication:manage offline_access',
    })
    expect(authorizeResponse.status).toBe(302)
    const location = authorizeResponse.headers.get('location') ?? ''
    const requestId = new URL(location).searchParams.get('request_id') ?? ''
    expect(requestId.length).toBeGreaterThan(0)
    const approved = await approveConsent(fixture, requestId, {
        projectIds: [fixture.project],
        capabilities: ['project:read', 'publication:manage'],
    })
    expect(approved.status).toBe(200)
    const { redirectTo } = (await approved.json()) as { redirectTo: string }
    const redirectUrl = new URL(redirectTo)
    expect(redirectUrl.searchParams.get('state')).toBe('state-123')
    const code = redirectUrl.searchParams.get('code') ?? ''
    expect(code.length).toBeGreaterThan(0)
    return { clientId, code }
}

describe('OAuth agent sign-in', () => {
    it('discovers metadata from the MCP URL and completes the code flow with rotation and reuse revocation', async () => {
        const fixture = await setup()
        try {
            const resource = await fixture.app.handle(
                new Request(`${baseURL}/.well-known/oauth-protected-resource/mcp`)
            )
            expect(resource.status).toBe(200)
            const resourceBody = (await resource.json()) as Record<string, unknown>
            expect(resourceBody.resource).toBe(`${baseURL}/mcp`)
            expect(resourceBody.authorization_servers).toEqual([baseURL])

            const server = await fixture.app.handle(
                new Request(`${baseURL}/.well-known/oauth-authorization-server`)
            )
            const serverBody = (await server.json()) as Record<string, unknown>
            expect(serverBody.issuer).toBe(baseURL)
            expect(serverBody.authorization_endpoint).toBe(`${baseURL}/oauth/authorize`)
            expect(serverBody.token_endpoint).toBe(`${baseURL}/oauth/token`)
            expect(serverBody.registration_endpoint).toBe(`${baseURL}/oauth/register`)
            expect(serverBody.device_authorization_endpoint).toBe(`${baseURL}/oauth/device/code`)
            expect(serverBody.code_challenge_methods_supported).toEqual(['S256'])

            const unauthenticated = await fixture.app.handle(
                new Request(`${baseURL}/mcp`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
                })
            )
            expect(unauthenticated.status).toBe(401)
            expect(unauthenticated.headers.get('www-authenticate')).toContain(
                `resource_metadata="${baseURL}/.well-known/oauth-protected-resource/mcp"`
            )

            const { clientId, code } = await completeCodeFlow(fixture)
            const tokenResponse = await tokenRequest(fixture.app, {
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri,
                code_verifier: verifier,
                client_id: clientId,
            })
            expect(tokenResponse.status).toBe(200)
            expect(tokenResponse.headers.get('cache-control')).toContain('no-store')
            const tokens = (await tokenResponse.json()) as {
                access_token: string
                refresh_token: string
                scope: string
            }
            expect(tokens.access_token.startsWith('postdot_oat_')).toBe(true)
            expect(tokens.scope).toContain('project:read')

            const replay = await tokenRequest(fixture.app, {
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri,
                code_verifier: verifier,
                client_id: clientId,
            })
            expect(replay.status).toBe(400)

            expect(
                (await bearerGet(fixture.app, '/api/projects', tokens.access_token)).status
            ).toBe(200)

            const client = new Client({ name: 'mcp-oauth-test', version: '1.0.0' })
            const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp`), {
                requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } },
                fetch: (input, init) => fixture.app.handle(new Request(input as string, init)),
            })
            await client.connect(transport)
            try {
                const tools = await client.listTools()
                expect(tools.tools.length).toBeGreaterThan(0)
                expect(tools.tools.some(tool => tool.name.includes('oauth'))).toBe(false)
            } finally {
                await client.close()
            }

            const refreshed = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: tokens.refresh_token,
                client_id: clientId,
            })
            expect(refreshed.status).toBe(200)
            const refreshedBody = (await refreshed.json()) as {
                access_token: string
                refresh_token: string
            }
            expect(refreshedBody.refresh_token).not.toBe(tokens.refresh_token)
            expect(
                (await bearerGet(fixture.app, '/api/projects', refreshedBody.access_token)).status
            ).toBe(200)

            const reused = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: tokens.refresh_token,
                client_id: clientId,
            })
            expect(reused.status).toBe(400)
            expect(
                (await bearerGet(fixture.app, '/api/projects', refreshedBody.access_token)).status
            ).toBe(401)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('refuses unvalidated redirect URIs, plain PKCE and a wrong verifier', async () => {
        const fixture = await setup()
        try {
            const clientId = await registerClient(fixture.app)

            const badRedirect = await authorize(fixture.app, clientId, {
                redirect: 'https://evil.example.com/callback',
            })
            expect(badRedirect.status).toBe(400)
            expect(badRedirect.headers.get('location')).toBeNull()

            const plain = await authorize(fixture.app, clientId, { method: 'plain' })
            expect(plain.status).toBe(302)
            const plainLocation = new URL(plain.headers.get('location') ?? '')
            expect(plainLocation.origin).toBe('http://localhost:9999')
            expect(plainLocation.searchParams.get('error')).toBe('invalid_request')

            const { code } = await completeCodeFlow(fixture)
            const wrongVerifier = await tokenRequest(fixture.app, {
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri,
                code_verifier: `verifier-${'b'.repeat(50)}`,
                client_id: clientId,
            })
            expect(wrongVerifier.status).toBe(400)
            expect(((await wrongVerifier.json()) as { error: string }).error).toBe('invalid_grant')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('caps consent at the drafts ceiling and revokes through the grants list', async () => {
        const fixture = await setup()
        try {
            const clientId = await registerClient(fixture.app)
            const authorizeResponse = await authorize(fixture.app, clientId, {
                scope: 'instance:admin project:read offline_access',
            })
            const requestId =
                new URL(authorizeResponse.headers.get('location') ?? '').searchParams.get(
                    'request_id'
                ) ?? ''
            const detail = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${requestId}`, {
                    headers: { cookie: fixture.cookie },
                })
            )
            const detailBody = (await detail.json()) as { defaultCapabilities: string[] }
            expect(detailBody.defaultCapabilities).toEqual(['project:read'])

            const escalation = await approveConsent(fixture, requestId, {
                projectIds: [fixture.project],
                capabilities: ['instance:admin'],
            })
            expect(escalation.status).toBe(400)

            const foreignProject = await approveConsent(fixture, requestId, {
                projectIds: ['no-such-project'],
                capabilities: ['project:read'],
            })
            expect(foreignProject.status).toBe(400)

            const approved = await approveConsent(fixture, requestId, {
                projectIds: [fixture.project],
                capabilities: ['project:read'],
            })
            expect(approved.status).toBe(200)
            const { redirectTo } = (await approved.json()) as { redirectTo: string }
            const code = new URL(redirectTo).searchParams.get('code') ?? ''
            const tokenResponse = await tokenRequest(fixture.app, {
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri,
                code_verifier: verifier,
                client_id: clientId,
            })
            const tokens = (await tokenResponse.json()) as { access_token: string; scope: string }
            expect(tokens.scope).not.toContain('instance:admin')

            const createProject = await fixture.app.handle(
                new Request(`${baseURL}/api/projects`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        authorization: `Bearer ${tokens.access_token}`,
                    },
                    body: JSON.stringify({ name: 'Forbidden' }),
                })
            )
            expect(createProject.status).toBe(403)

            const grantsResponse = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/grants`, { headers: { cookie: fixture.cookie } })
            )
            const grantsBody = (await grantsResponse.json()) as {
                grants: { id: string; clientName: string }[]
            }
            expect(grantsBody.grants[0]?.clientName).toBe('Claude Test')
            const grantId = grantsBody.grants[0]!.id

            expect(
                (await bearerGet(fixture.app, '/api/projects', tokens.access_token)).status
            ).toBe(200)
            const revoked = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/grants/${grantId}`, {
                    method: 'DELETE',
                    headers: { cookie: fixture.cookie },
                })
            )
            expect(revoked.status).toBe(200)
            expect(
                (await bearerGet(fixture.app, '/api/projects', tokens.access_token)).status
            ).toBe(401)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('runs the device flow for the CLI, including denial', async () => {
        const fixture = await setup()
        try {
            const start = await fixture.app.handle(
                new Request(`${baseURL}/oauth/device/code`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({
                        client_id: 'postdot-cli',
                        scope: 'project:read publication:manage offline_access',
                    }).toString(),
                })
            )
            expect(start.status).toBe(200)
            const started = (await start.json()) as {
                device_code: string
                user_code: string
                verification_uri_complete: string
            }
            expect(started.user_code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)

            const poll = () =>
                tokenRequest(fixture.app, {
                    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                    device_code: started.device_code,
                    client_id: 'postdot-cli',
                })

            const pending = await poll()
            expect(((await pending.json()) as { error: string }).error).toBe(
                'authorization_pending'
            )
            const tooFast = await poll()
            expect(((await tooFast.json()) as { error: string }).error).toBe('slow_down')

            const approve = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/device/${started.user_code}/approve`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: fixture.cookie },
                    body: JSON.stringify({
                        projectIds: [fixture.project],
                        capabilities: ['project:read', 'publication:manage'],
                    }),
                })
            )
            expect(approve.status).toBe(200)

            const granted = await poll()
            expect(granted.status).toBe(200)
            const grantedBody = (await granted.json()) as {
                access_token: string
                refresh_token: string
            }
            expect(
                (await bearerGet(fixture.app, '/api/projects', grantedBody.access_token)).status
            ).toBe(200)

            const revoke = await fixture.app.handle(
                new Request(`${baseURL}/oauth/revoke`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({ token: grantedBody.refresh_token }).toString(),
                })
            )
            expect(revoke.status).toBe(200)
            expect(
                (await bearerGet(fixture.app, '/api/projects', grantedBody.access_token)).status
            ).toBe(401)

            const deniedStart = await fixture.app.handle(
                new Request(`${baseURL}/oauth/device/code`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({ client_id: 'postdot-cli' }).toString(),
                })
            )
            const deniedBody = (await deniedStart.json()) as {
                device_code: string
                user_code: string
            }
            const deny = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/device/${deniedBody.user_code}/deny`, {
                    method: 'POST',
                    headers: { cookie: fixture.cookie },
                })
            )
            expect(deny.status).toBe(200)
            const deniedPoll = await tokenRequest(fixture.app, {
                grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                device_code: deniedBody.device_code,
                client_id: 'postdot-cli',
            })
            expect(((await deniedPoll.json()) as { error: string }).error).toBe('access_denied')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('resolves a grant for an inaccessible project to not found', async () => {
        const fixture = await setup()
        try {
            const owner = await fixture.database.sql
                .statement<{ id: string }>('select id from "user" where email = ?1')
                .get('agent@postdot.local')
            const store = createOAuthStore(fixture.database)
            await store.registerClient({
                clientId: 'manual-client',
                clientSecretHash: null,
                name: 'Manual',
                redirectUris: [],
                grantTypes: ['refresh_token'],
                responseTypes: ['code'],
                tokenEndpointAuthMethod: 'none',
                registrationTokenHash: null,
                createdAt: now,
            })
            await store.createDeviceRequest({
                deviceCodeHash: 'manual-device',
                userCodeHash: 'manual-user',
                clientId: 'manual-client',
                clientName: 'Manual',
                scope: '',
                status: 'pending',
                userId: null,
                grantId: null,
                lastPolledAt: null,
                expiresAt: now + 600_000,
                createdAt: now,
                decidedAt: null,
            })
            await store.approveDeviceRequest({
                userCodeHash: 'manual-user',
                userId: owner!.id,
                grant: {
                    id: 'manual-grant',
                    userId: owner!.id,
                    clientId: 'manual-client',
                    clientName: 'Manual',
                    projectIds: ['no-such-project'],
                    capabilities: ['project:read'],
                    scope: 'project:read',
                    createdAt: now,
                    revokedAt: null,
                    lastUsedAt: null,
                    lastClient: null,
                },
                now,
            })
            const token = `postdot_oat_${'x'.repeat(43)}`
            await store.issueTokenPair({
                id: 'manual-token',
                grantId: 'manual-grant',
                familyId: 'manual-family',
                accessHash: sha256Hex(token),
                refreshHash: null,
                accessExpiresAt: now + 3_600_000,
                refreshExpiresAt: null,
                now,
            })
            const response = await bearerGet(fixture.app, '/api/projects/no-such-project', token)
            expect(response.status).toBe(404)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
