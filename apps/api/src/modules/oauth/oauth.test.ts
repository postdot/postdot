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
import {
    createClientMetadataResolver,
    type ClientMetadataResolver,
} from './client-metadata-document'
import { sha256Hex } from './crypto'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const redirectUri = 'http://localhost:9999/callback'
const verifier = `verifier-${'a'.repeat(50)}`

function challengeFor(value: string): string {
    return createHash('sha256').update(value, 'ascii').digest('base64url')
}

const clientDocumentUrl = 'https://client.example.com/oauth/client-metadata.json'

/** A resolver whose fetch answers one document, so the flow runs without a network. */
function documentResolver() {
    return createClientMetadataResolver({
        fetch: (async () =>
            new Response(
                JSON.stringify({
                    client_id: clientDocumentUrl,
                    client_name: 'Claude',
                    redirect_uris: [redirectUri],
                    token_endpoint_auth_method: 'none',
                    grant_types: ['authorization_code', 'refresh_token'],
                    response_types: ['code'],
                }),
                { status: 200, headers: { 'content-type': 'application/json' } }
            )) as unknown as typeof fetch,
    })
}

async function createFixture(metadataResolver: ClientMetadataResolver = documentResolver()) {
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test-v1',
    })
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
        allowAdditionalSignups: 'members',
    })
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
        oauthClientMetadata: metadataResolver,
    })
    return { app, database }
}

type FixtureApp = ReturnType<typeof createApp>

async function setup(metadataResolver?: ClientMetadataResolver) {
    const fixture = await createFixture(metadataResolver)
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
    options: { scope?: string; method?: string; redirect?: string; resource?: string } = {}
): Promise<Response> {
    const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: options.redirect ?? redirectUri,
        response_type: 'code',
        state: 'state-123',
        code_challenge: challengeFor(verifier),
        code_challenge_method: options.method ?? 'S256',
        ...(options.scope === undefined ? {} : { scope: options.scope }),
        ...(options.resource === undefined ? {} : { resource: options.resource }),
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

function bindingCookieOf(response: Response): string {
    const header = response.headers.get('set-cookie') ?? ''
    const match = /postdot_oauth_request=([^;]+)/u.exec(header)
    return match === null ? '' : `postdot_oauth_request=${match[1]}`
}

async function approveConsent(
    fixture: Awaited<ReturnType<typeof setup>>,
    requestId: string,
    body: { projectIds: string[]; capabilities: string[] },
    bindingCookie = ''
): Promise<Response> {
    return fixture.app.handle(
        new Request(`${baseURL}/api/oauth/authorize/${requestId}/approve`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                cookie:
                    bindingCookie === '' ? fixture.cookie : `${fixture.cookie}; ${bindingCookie}`,
            },
            body: JSON.stringify(body),
        })
    )
}

async function listToolsWithToken(
    fixtureApp: FixtureApp,
    token: string
): Promise<unknown[] | null> {
    const client = new Client({ name: 'mcp-oauth-test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: (input, init) => fixtureApp.handle(new Request(input as string, init)),
    })
    try {
        await client.connect(transport)
        return (await client.listTools()).tools as unknown[]
    } catch {
        return null
    } finally {
        await client.close().catch(() => undefined)
    }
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
    const approved = await approveConsent(
        fixture,
        requestId,
        {
            projectIds: [fixture.project],
            capabilities: ['project:read', 'publication:manage'],
        },
        bindingCookieOf(authorizeResponse)
    )
    expect(approved.status).toBe(200)
    const { redirectTo } = (await approved.json()) as { redirectTo: string }
    const redirectUrl = new URL(redirectTo)
    expect(redirectUrl.searchParams.get('state')).toBe('state-123')
    const code = redirectUrl.searchParams.get('code') ?? ''
    expect(code.length).toBeGreaterThan(0)
    return { clientId, code }
}

describe('OAuth agent sign-in', () => {
    it('signs in a client that presents a metadata document URL instead of registering', async () => {
        const fixture = await setup()
        try {
            const authorizeResponse = await authorize(fixture.app, clientDocumentUrl, {
                scope: 'project:read publication:manage offline_access',
            })
            expect(authorizeResponse.status).toBe(302)
            const requestId =
                new URL(authorizeResponse.headers.get('location') ?? '').searchParams.get(
                    'request_id'
                ) ?? ''
            expect(requestId.length).toBeGreaterThan(0)

            // The consent screen names the client from its own document.
            const detail = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${requestId}`, {
                    headers: {
                        cookie: `${fixture.cookie}; ${bindingCookieOf(authorizeResponse)}`,
                    },
                })
            )
            expect(detail.status).toBe(200)
            expect(((await detail.json()) as { clientName: string }).clientName).toBe('Claude')

            const approved = await approveConsent(
                fixture,
                requestId,
                {
                    projectIds: [fixture.project],
                    capabilities: ['project:read', 'publication:manage'],
                },
                bindingCookieOf(authorizeResponse)
            )
            expect(approved.status).toBe(200)
            const { redirectTo } = (await approved.json()) as { redirectTo: string }
            const code = new URL(redirectTo).searchParams.get('code') ?? ''

            const tokenResponse = await tokenRequest(fixture.app, {
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri,
                code_verifier: verifier,
                client_id: clientDocumentUrl,
            })
            expect(tokenResponse.status).toBe(200)
            const tokens = (await tokenResponse.json()) as { access_token: string }
            expect(await listToolsWithToken(fixture.app, tokens.access_token)).not.toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('re-reads a republished document and refuses one that stops answering', async () => {
        // A document is the client's own publication, so the name and redirect URIs
        // on the consent screen and in the token request have to be the ones it
        // publishes now, and a document that goes away has to end the connection.
        const published: { body: Record<string, unknown> | null } = {
            body: {
                client_id: clientDocumentUrl,
                client_name: 'Claude',
                redirect_uris: [redirectUri],
                token_endpoint_auth_method: 'none',
                grant_types: ['authorization_code', 'refresh_token'],
                response_types: ['code'],
            },
        }
        const resolver = createClientMetadataResolver({
            cacheTtlMs: 0,
            fetch: (async () => {
                if (published.body === null) throw new Error('document withdrawn')
                return new Response(JSON.stringify(published.body), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                })
            }) as unknown as typeof fetch,
        })
        const fixture = await setup(resolver)
        try {
            const first = await authorize(fixture.app, clientDocumentUrl)
            expect(first.status).toBe(302)
            const firstRequest =
                new URL(first.headers.get('location') ?? '').searchParams.get('request_id') ?? ''
            const firstDetail = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${firstRequest}`, {
                    headers: { cookie: `${fixture.cookie}; ${bindingCookieOf(first)}` },
                })
            )
            const firstBody = (await firstDetail.json()) as {
                clientName: string
                clientHost: string | null
            }
            expect(firstBody.clientName).toBe('Claude')
            expect(firstBody.clientHost).toBe('client.example.com')

            const secondRedirect = 'http://localhost:9999/other'
            published.body = {
                ...published.body,
                client_name: 'Claude Code',
                redirect_uris: [secondRedirect],
            }

            // The redirect URI it dropped is no longer accepted, and the one it
            // publishes now is, without registering anything again.
            const stale = await authorize(fixture.app, clientDocumentUrl)
            expect(stale.status).toBe(400)
            const fresh = await authorize(fixture.app, clientDocumentUrl, {
                redirect: secondRedirect,
            })
            expect(fresh.status).toBe(302)
            const freshRequest =
                new URL(fresh.headers.get('location') ?? '').searchParams.get('request_id') ?? ''
            const freshDetail = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${freshRequest}`, {
                    headers: { cookie: `${fixture.cookie}; ${bindingCookieOf(fresh)}` },
                })
            )
            expect(((await freshDetail.json()) as { clientName: string }).clientName).toBe(
                'Claude Code'
            )

            // With the document gone, the row the client left behind is not a
            // fallback: an unreadable document is an unknown client.
            published.body = null
            const withdrawn = await authorize(fixture.app, clientDocumentUrl, {
                redirect: secondRedirect,
            })
            expect(withdrawn.status).toBe(400)
            expect(((await withdrawn.json()) as { error: string }).error).toBe('invalid_client')
            const withdrawnDetail = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${freshRequest}`, {
                    headers: { cookie: `${fixture.cookie}; ${bindingCookieOf(fresh)}` },
                })
            )
            expect(withdrawnDetail.status).toBe(404)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('lists a client that identified itself with a document and lets an operator remove it', async () => {
        const fixture = await setup()
        try {
            const signedIn = await authorize(fixture.app, clientDocumentUrl)
            expect(signedIn.status).toBe(302)

            const listed = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/clients`, {
                    headers: { cookie: fixture.cookie },
                })
            )
            expect(listed.status).toBe(200)
            const clients = (
                (await listed.json()) as {
                    clients: { clientId: string; kind: string; name: string }[]
                }
            ).clients
            const documentClient = clients.find(client => client.clientId === clientDocumentUrl)
            expect(documentClient?.kind).toBe('metadata_document')
            expect(documentClient?.name).toBe('Claude')

            const removed = await fixture.app.handle(
                new Request(
                    `${baseURL}/api/oauth/clients/${encodeURIComponent(clientDocumentUrl)}`,
                    { method: 'DELETE', headers: { cookie: fixture.cookie } }
                )
            )
            expect(removed.status).toBe(200)
            const afterRemoval = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/clients`, {
                    headers: { cookie: fixture.cookie },
                })
            )
            const remaining = ((await afterRemoval.json()) as { clients: { clientId: string }[] })
                .clients
            expect(remaining.map(client => client.clientId)).not.toContain(clientDocumentUrl)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('registers a client by hand for the providers that need an exact redirect', async () => {
        const fixture = await setup()
        try {
            const created = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/clients`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: fixture.cookie },
                    body: JSON.stringify({
                        name: 'Gemini Enterprise',
                        redirectUris: ['https://vertexaisearch.cloud.google.com/oauth-redirect'],
                        tokenEndpointAuthMethod: 'client_secret_post',
                    }),
                })
            )
            expect(created.status).toBe(201)
            const body = (await created.json()) as {
                client: { clientId: string; name: string }
                clientSecret: string
            }
            expect(body.client.name).toBe('Gemini Enterprise')
            expect(body.clientSecret.length).toBeGreaterThan(0)

            const listed = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/clients`, {
                    headers: { cookie: fixture.cookie },
                })
            )
            expect(listed.status).toBe(200)
            const clients = ((await listed.json()) as { clients: { clientId: string }[] }).clients
            expect(clients.map(client => client.clientId)).toContain(body.client.clientId)

            // The registered client authenticates with its secret and gets a code.
            const authorizeResponse = await authorize(fixture.app, body.client.clientId, {
                redirect: 'https://vertexaisearch.cloud.google.com/oauth-redirect',
                scope: 'project:read offline_access',
            })
            expect(authorizeResponse.status).toBe(302)
            const requestId =
                new URL(authorizeResponse.headers.get('location') ?? '').searchParams.get(
                    'request_id'
                ) ?? ''
            const approved = await approveConsent(
                fixture,
                requestId,
                { projectIds: [fixture.project], capabilities: ['project:read'] },
                bindingCookieOf(authorizeResponse)
            )
            expect(approved.status).toBe(200)
            const { redirectTo } = (await approved.json()) as { redirectTo: string }
            const code = new URL(redirectTo).searchParams.get('code') ?? ''
            const exchanged = await tokenRequest(fixture.app, {
                grant_type: 'authorization_code',
                code,
                redirect_uri: 'https://vertexaisearch.cloud.google.com/oauth-redirect',
                code_verifier: verifier,
                client_id: body.client.clientId,
                client_secret: body.clientSecret,
            })
            expect(exchanged.status).toBe(200)

            const removed = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/clients/${body.client.clientId}`, {
                    method: 'DELETE',
                    headers: { cookie: fixture.cookie },
                })
            )
            expect(removed.status).toBe(200)
            expect(((await removed.json()) as { ok: boolean }).ok).toBe(true)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('refuses a client document it cannot vouch for', async () => {
        const fixture = await setup()
        try {
            const unknown = await authorize(fixture.app, 'https://nowhere.example.com/meta.json')
            expect(unknown.status).toBe(400)
            expect(((await unknown.json()) as { error: string }).error).toBe('invalid_client')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('lets the document ChatGPT publishes reach the consent screen', async () => {
        // The shape read from https://chatgpt.com/oauth/client.json on 2026-12-18,
        // re-read for #548: ChatGPT prefers private_key_jwt and lists a jwt-bearer
        // grant it does not need here, but supports none, so discovery sending it
        // down the metadata-document path must end at consent, not invalid_client.
        const chatgptClientId = 'https://chatgpt.com/oauth/client.json'
        const resolver = createClientMetadataResolver({
            fetch: (async () =>
                new Response(
                    JSON.stringify({
                        client_id: chatgptClientId,
                        client_uri: 'https://chatgpt.com/',
                        redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
                        client_name: 'ChatGPT',
                        token_endpoint_auth_method: 'private_key_jwt',
                        token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
                        grant_types: [
                            'authorization_code',
                            'refresh_token',
                            'urn:ietf:params:oauth:grant-type:jwt-bearer',
                        ],
                        response_types: ['code'],
                    }),
                    { status: 200, headers: { 'content-type': 'application/json' } }
                )) as unknown as typeof fetch,
        })
        const fixture = await setup(resolver)
        try {
            const authorized = await authorize(fixture.app, chatgptClientId, {
                redirect: 'https://chatgpt.com/connector_platform_oauth_redirect',
                scope: 'project:read',
            })
            expect(authorized.status).toBe(302)
            const requestId =
                new URL(authorized.headers.get('location') ?? '').searchParams.get('request_id') ??
                ''
            expect(requestId.length).toBeGreaterThan(0)
            const detail = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${requestId}`, {
                    headers: { cookie: `${fixture.cookie}; ${bindingCookieOf(authorized)}` },
                })
            )
            expect(detail.status).toBe(200)
            const detailBody = (await detail.json()) as {
                clientName: string
                clientHost: string | null
            }
            expect(detailBody.clientName).toBe('ChatGPT')
            expect(detailBody.clientHost).toBe('chatgpt.com')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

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
            // Clients such as Claude and ChatGPT read a metadata document only
            // when this is advertised; without it they fall back to registration.
            expect(serverBody.client_id_metadata_document_supported).toBe(true)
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

            // The grant was issued for the MCP resource, so REST rejects the token.
            expect(
                (await bearerGet(fixture.app, '/api/projects', tokens.access_token)).status
            ).toBe(401)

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
            expect(await listToolsWithToken(fixture.app, refreshedBody.access_token)).not.toBeNull()

            const reused = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: tokens.refresh_token,
                client_id: clientId,
            })
            expect(reused.status).toBe(400)
            expect(await listToolsWithToken(fixture.app, refreshedBody.access_token)).toBeNull()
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

    it('grants pictures only to a client that asks for them, without advertising it', async () => {
        const fixture = await setup()
        try {
            const clientId = await registerClient(fixture.app)
            const defaultsFor = async (scope: string) => {
                const started = await authorize(fixture.app, clientId, { scope })
                const requestId =
                    new URL(started.headers.get('location') ?? '').searchParams.get('request_id') ??
                    ''
                const binding = bindingCookieOf(started)
                const detail = await fixture.app.handle(
                    new Request(`${baseURL}/api/oauth/authorize/${requestId}`, {
                        headers: { cookie: `${fixture.cookie}; ${binding}` },
                    })
                )
                const body = (await detail.json()) as { defaultCapabilities: string[] }
                return { requestId, binding, defaults: body.defaultCapabilities }
            }
            const plain = await defaultsFor('project:read publication:manage')
            expect(plain.defaults).toEqual(['project:read', 'publication:manage'])
            const asked = await defaultsFor(
                'project:read publication:manage publication:record media:manage'
            )
            expect(asked.defaults).toEqual([
                'project:read',
                'publication:manage',
                'publication:record',
                'media:manage',
            ])
            const approved = await approveConsent(
                fixture,
                asked.requestId,
                { projectIds: [fixture.project], capabilities: asked.defaults },
                asked.binding
            )
            expect(approved.status).toBe(200)

            const advertised = await fixture.app.handle(
                new Request(`${baseURL}/.well-known/oauth-protected-resource/mcp`)
            )
            expect(
                ((await advertised.json()) as { scopes_supported: string[] }).scopes_supported
            ).not.toContain('media:manage')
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
            const binding = bindingCookieOf(authorizeResponse)
            const detail = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${requestId}`, {
                    headers: { cookie: `${fixture.cookie}; ${binding}` },
                })
            )
            const detailBody = (await detail.json()) as { defaultCapabilities: string[] }
            expect(detailBody.defaultCapabilities).toEqual(['project:read'])

            const escalation = await approveConsent(
                fixture,
                requestId,
                {
                    projectIds: [fixture.project],
                    capabilities: ['instance:admin'],
                },
                binding
            )
            expect(escalation.status).toBe(400)

            const foreignProject = await approveConsent(
                fixture,
                requestId,
                {
                    projectIds: ['no-such-project'],
                    capabilities: ['project:read'],
                },
                binding
            )
            expect(foreignProject.status).toBe(400)

            const approved = await approveConsent(
                fixture,
                requestId,
                {
                    projectIds: [fixture.project],
                    capabilities: ['project:read'],
                },
                binding
            )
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
            const tokens = (await tokenResponse.json()) as {
                access_token: string
                refresh_token: string
                scope: string
            }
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
            // MCP-scoped token: the REST management surface refuses it outright.
            expect(createProject.status).toBe(401)

            const grantsResponse = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/grants`, { headers: { cookie: fixture.cookie } })
            )
            const grantsBody = (await grantsResponse.json()) as {
                grants: { id: string; clientName: string }[]
            }
            expect(grantsBody.grants[0]?.clientName).toBe('Claude Test')
            const grantId = grantsBody.grants[0]!.id

            const aliveRefresh = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: tokens.refresh_token,
                client_id: clientId,
            })
            expect(aliveRefresh.status).toBe(200)
            const aliveBody = (await aliveRefresh.json()) as { refresh_token: string }
            const revoked = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/grants/${grantId}`, {
                    method: 'DELETE',
                    headers: { cookie: fixture.cookie },
                })
            )
            expect(revoked.status).toBe(200)
            const deadRefresh = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: aliveBody.refresh_token,
                client_id: clientId,
            })
            expect(deadRefresh.status).toBe(400)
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
                    body: new URLSearchParams({
                        token: grantedBody.refresh_token,
                        client_id: 'postdot-cli',
                    }).toString(),
                })
            )
            expect(revoke.status).toBe(200)
            const deadDeviceRefresh = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: grantedBody.refresh_token,
                client_id: 'postdot-cli',
            })
            expect(deadDeviceRefresh.status).toBe(400)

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
                resource: null,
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
                    resource: 'http://localhost:3000',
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

    it('binds approval to the browser that started the request', async () => {
        const fixture = await setup()
        try {
            const clientId = await registerClient(fixture.app)
            const authorizeResponse = await authorize(fixture.app, clientId, {
                scope: 'project:read publication:manage offline_access',
            })
            expect(authorizeResponse.headers.get('set-cookie')).toContain('postdot_oauth_request=')
            const requestId =
                new URL(authorizeResponse.headers.get('location') ?? '').searchParams.get(
                    'request_id'
                ) ?? ''
            const binding = bindingCookieOf(authorizeResponse)

            const detailWithoutBinding = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${requestId}`, {
                    headers: { cookie: fixture.cookie },
                })
            )
            expect(detailWithoutBinding.status).toBe(403)
            expect(
                ((await detailWithoutBinding.json()) as { error: { code: string } }).error.code
            ).toBe('oauth_browser_binding_required')

            const decision = {
                projectIds: [fixture.project],
                capabilities: ['project:read', 'publication:manage'],
            }
            expect((await approveConsent(fixture, requestId, decision)).status).toBe(403)
            expect((await approveConsent(fixture, requestId, decision, `${binding}x`)).status).toBe(
                403
            )
            expect((await approveConsent(fixture, requestId, decision, binding)).status).toBe(200)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('registers the display names the real clients send, and refuses wildcard hosts', async () => {
        const fixture = await setup()
        try {
            const register = (body: Record<string, unknown>) =>
                fixture.app.handle(
                    new Request(`${baseURL}/oauth/register`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(body),
                    })
                )
            // As the ChatGPT connector registers (read 2026-12-18): its own name is
            // the one the screen shows, and refusing it blocked ChatGPT entirely.
            const chatgpt = await register({
                client_name: 'ChatGPT',
                redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
                token_endpoint_auth_method: 'none',
                grant_types: ['authorization_code', 'refresh_token'],
                response_types: ['code'],
            })
            expect(chatgpt.status).toBe(201)
            const chatgptClient = (await chatgpt.json()) as {
                client_id: string
                client_name: string
            }
            expect(chatgptClient.client_name).toBe('ChatGPT')

            // As the Claude connector on the web registers when it falls back to DCR.
            const claude = await register({
                client_name: 'Claude',
                redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
                token_endpoint_auth_method: 'none',
                grant_types: ['authorization_code', 'refresh_token'],
                response_types: ['code'],
            })
            expect(claude.status).toBe(201)

            // The consent screen still marks the name as the client's own claim, and
            // shows the host that will receive the browser: for a registered client
            // that host is the fact an operator can check.
            const authorized = await authorize(fixture.app, chatgptClient.client_id, {
                redirect: 'https://chatgpt.com/connector_platform_oauth_redirect',
                scope: 'project:read',
            })
            expect(authorized.status).toBe(302)
            const requestId =
                new URL(authorized.headers.get('location') ?? '').searchParams.get('request_id') ??
                ''
            const detail = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/authorize/${requestId}`, {
                    headers: {
                        cookie: `${fixture.cookie}; ${bindingCookieOf(authorized)}`,
                    },
                })
            )
            expect(detail.status).toBe(200)
            const detailBody = (await detail.json()) as {
                clientName: string
                clientHost: string | null
                redirectUriHost: string | null
                unverified: boolean
            }
            expect(detailBody.clientName).toBe('ChatGPT')
            expect(detailBody.clientHost).toBeNull()
            expect(detailBody.redirectUriHost).toBe('chatgpt.com')
            expect(detailBody.unverified).toBe(true)

            const wildcard = await register({
                client_name: 'Wildcard client',
                redirect_uris: ['https://*.example.com/callback'],
            })
            expect(wildcard.status).toBe(400)
            expect(((await wildcard.json()) as { error: string }).error).toBe(
                'invalid_redirect_uri'
            )
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('publishes the configured issuer, never the request Host', async () => {
        const fixture = await setup()
        try {
            const spoofed = await fixture.app.handle(
                new Request('http://evil.example/.well-known/oauth-authorization-server')
            )
            const body = (await spoofed.json()) as { issuer: string }
            expect(body.issuer).toBe(baseURL)

            const unauthenticated = await fixture.app.handle(
                new Request('http://evil.example/mcp', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
                })
            )
            expect(unauthenticated.headers.get('www-authenticate')).toContain(
                `resource_metadata="${baseURL}/.well-known/oauth-protected-resource/mcp"`
            )
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('loopback redirect matching allows another port but requires the registered query', async () => {
        const fixture = await setup()
        try {
            const registered = await fixture.app.handle(
                new Request(`${baseURL}/oauth/register`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        client_name: 'Loopback client',
                        redirect_uris: ['http://localhost:9999/callback?x=1'],
                        token_endpoint_auth_method: 'none',
                    }),
                })
            )
            const { client_id: clientId } = (await registered.json()) as { client_id: string }
            const otherPort = await authorize(fixture.app, clientId, {
                redirect: 'http://localhost:8080/callback?x=1',
            })
            expect(otherPort.status).toBe(302)
            expect(otherPort.headers.get('location')).toContain('/oauth/consent')
            const otherQuery = await authorize(fixture.app, clientId, {
                redirect: 'http://localhost:8080/callback?x=2',
            })
            expect(otherQuery.status).toBe(400)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('scopes tokens to the requested resource and rejects foreign resources', async () => {
        const fixture = await setup()
        try {
            const foreign = await authorize(fixture.app, await registerClient(fixture.app), {
                resource: 'https://evil.example/mcp',
            })
            expect(foreign.status).toBe(302)
            const foreignLocation = new URL(foreign.headers.get('location') ?? '')
            expect(foreignLocation.searchParams.get('error')).toBe('invalid_target')
            expect(foreignLocation.searchParams.get('iss')).toBe(baseURL)

            const clientId = await registerClient(fixture.app)
            const authorizeResponse = await authorize(fixture.app, clientId, {
                scope: 'project:read publication:manage offline_access',
                resource: baseURL,
            })
            const requestId =
                new URL(authorizeResponse.headers.get('location') ?? '').searchParams.get(
                    'request_id'
                ) ?? ''
            const approved = await approveConsent(
                fixture,
                requestId,
                {
                    projectIds: [fixture.project],
                    capabilities: ['project:read', 'publication:manage'],
                },
                bindingCookieOf(authorizeResponse)
            )
            expect(approved.status).toBe(200)
            const { redirectTo } = (await approved.json()) as { redirectTo: string }
            const redirectUrl = new URL(redirectTo)
            expect(redirectUrl.searchParams.get('iss')).toBe(baseURL)
            const code = redirectUrl.searchParams.get('code') ?? ''
            const mismatched = await tokenRequest(fixture.app, {
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri,
                code_verifier: verifier,
                client_id: clientId,
                resource: `${baseURL}/mcp`,
            })
            expect(mismatched.status).toBe(400)
            expect(((await mismatched.json()) as { error: string }).error).toBe('invalid_target')

            // The same whole-API resource succeeds without a mismatched indicator.
            const secondAuthorize = await authorize(fixture.app, clientId, {
                scope: 'project:read publication:manage offline_access',
                resource: baseURL,
            })
            const secondRequestId =
                new URL(secondAuthorize.headers.get('location') ?? '').searchParams.get(
                    'request_id'
                ) ?? ''
            const secondApproved = await approveConsent(
                fixture,
                secondRequestId,
                {
                    projectIds: [fixture.project],
                    capabilities: ['project:read', 'publication:manage'],
                },
                bindingCookieOf(secondAuthorize)
            )
            expect(secondApproved.status).toBe(200)
            const secondRedirect = new URL(
                ((await secondApproved.json()) as { redirectTo: string }).redirectTo
            )
            const secondTokens = (await (
                await tokenRequest(fixture.app, {
                    grant_type: 'authorization_code',
                    code: secondRedirect.searchParams.get('code') ?? '',
                    redirect_uri: redirectUri,
                    code_verifier: verifier,
                    client_id: clientId,
                })
            ).json()) as { access_token: string }
            expect(
                (await bearerGet(fixture.app, '/api/projects', secondTokens.access_token)).status
            ).toBe(200)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('revoke requires the owning client and revokes only its family', async () => {
        const fixture = await setup()
        try {
            const flowA = await completeCodeFlow(fixture)
            const tokensA = (await (
                await tokenRequest(fixture.app, {
                    grant_type: 'authorization_code',
                    code: flowA.code,
                    redirect_uri: redirectUri,
                    code_verifier: verifier,
                    client_id: flowA.clientId,
                })
            ).json()) as { access_token: string; refresh_token: string }
            const flowB = await completeCodeFlow(fixture)
            const tokensB = (await (
                await tokenRequest(fixture.app, {
                    grant_type: 'authorization_code',
                    code: flowB.code,
                    redirect_uri: redirectUri,
                    code_verifier: verifier,
                    client_id: flowB.clientId,
                })
            ).json()) as { access_token: string; refresh_token: string }

            const revoke = (form: Record<string, string>) =>
                fixture.app.handle(
                    new Request(`${baseURL}/oauth/revoke`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/x-www-form-urlencoded' },
                        body: new URLSearchParams(form).toString(),
                    })
                )
            expect((await revoke({ token: tokensA.refresh_token })).status).toBe(401)
            expect(
                (await revoke({ token: tokensA.refresh_token, client_id: flowB.clientId })).status
            ).toBe(401)
            // A's grant is untouched by the refused attempts.
            const refreshedA = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: tokensA.refresh_token,
                client_id: flowA.clientId,
            })
            expect(refreshedA.status).toBe(200)
            const refreshedABody = (await refreshedA.json()) as { refresh_token: string }

            expect(
                (
                    await revoke({
                        token: refreshedABody.refresh_token,
                        client_id: flowA.clientId,
                    })
                ).status
            ).toBe(200)
            const deadA = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: refreshedABody.refresh_token,
                client_id: flowA.clientId,
            })
            expect(deadA.status).toBe(400)
            const aliveB = await tokenRequest(fixture.app, {
                grant_type: 'refresh_token',
                refresh_token: tokensB.refresh_token,
                client_id: flowB.clientId,
            })
            expect(aliveB.status).toBe(200)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('device codes are bound to their client and offline access follows the request', async () => {
        const fixture = await setup()
        try {
            const registeredOther = await fixture.app.handle(
                new Request(`${baseURL}/oauth/register`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        client_name: 'Other device client',
                        redirect_uris: [redirectUri],
                        grant_types: [
                            'authorization_code',
                            'refresh_token',
                            'urn:ietf:params:oauth:grant-type:device_code',
                        ],
                        token_endpoint_auth_method: 'none',
                    }),
                })
            )
            const otherClient = ((await registeredOther.json()) as { client_id: string }).client_id
            const deviceForm = (fields: Record<string, string>) =>
                fixture.app.handle(
                    new Request(`${baseURL}/oauth/device/code`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/x-www-form-urlencoded' },
                        body: new URLSearchParams(fields).toString(),
                    })
                )
            const started = (await (
                await deviceForm({
                    client_id: 'postdot-cli',
                    scope: 'project:read publication:manage offline_access',
                })
            ).json()) as { device_code: string; user_code: string }
            const wrongClient = await tokenRequest(fixture.app, {
                grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                device_code: started.device_code,
                client_id: otherClient,
            })
            expect(((await wrongClient.json()) as { error: string }).error).toBe(
                'unauthorized_client'
            )

            const limited = (await (
                await deviceForm({ client_id: 'postdot-cli', scope: 'project:read' })
            ).json()) as { device_code: string; user_code: string }
            const approve = await fixture.app.handle(
                new Request(`${baseURL}/api/oauth/device/${limited.user_code}/approve`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: fixture.cookie },
                    body: JSON.stringify({
                        projectIds: [fixture.project],
                        capabilities: ['project:read'],
                    }),
                })
            )
            expect(approve.status).toBe(200)
            const granted = await tokenRequest(fixture.app, {
                grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                device_code: limited.device_code,
                client_id: 'postdot-cli',
            })
            expect(granted.status).toBe(200)
            const grantedBody = (await granted.json()) as Record<string, unknown>
            expect(grantedBody.refresh_token).toBeUndefined()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rate limits authorization requests', async () => {
        const fixture = await setup()
        try {
            const rateClient = await registerClient(fixture.app)
            let rateLimited = false
            for (let attempt = 0; attempt < 35; attempt += 1) {
                const response = await authorize(fixture.app, rateClient)
                if (response.status === 429) rateLimited = true
            }
            expect(rateLimited).toBe(true)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('caps active grants per user and client', async () => {
        const fixture = await setup()
        try {
            const clientId = await registerClient(fixture.app)
            for (let grantIndex = 0; grantIndex < 5; grantIndex += 1) {
                const authorizeResponse = await authorize(fixture.app, clientId, {
                    scope: 'project:read offline_access',
                })
                const requestId =
                    new URL(authorizeResponse.headers.get('location') ?? '').searchParams.get(
                        'request_id'
                    ) ?? ''
                const approved = await approveConsent(
                    fixture,
                    requestId,
                    {
                        projectIds: [fixture.project],
                        capabilities: ['project:read'],
                    },
                    bindingCookieOf(authorizeResponse)
                )
                expect(approved.status).toBe(200)
            }
            const sixth = await authorize(fixture.app, clientId, {
                scope: 'project:read offline_access',
            })
            const sixthRequestId =
                new URL(sixth.headers.get('location') ?? '').searchParams.get('request_id') ?? ''
            const sixthApproval = await approveConsent(
                fixture,
                sixthRequestId,
                {
                    projectIds: [fixture.project],
                    capabilities: ['project:read'],
                },
                bindingCookieOf(sixth)
            )
            expect(sixthApproval.status).toBe(400)
            expect(((await sixthApproval.json()) as { error: { code: string } }).error.code).toBe(
                'oauth_grant_limit'
            )
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})

describe('the browser extension', () => {
    it('offers every project the person can open, and names the one it refuses', async () => {
        const fixture = await setup()
        try {
            const created = await fixture.json('/api/projects', { name: 'Seen from the workspace' })
            const seen = ((await created.json()) as { project: { id: string } }).project.id
            // They run the workspace: it opens its projects, without a grant of their own.
            await fixture.database.sql
                .statement('delete from project_user_grants where project_id = ?1')
                .run(seen)
            const authorizeResponse = await authorize(
                fixture.app,
                await registerClient(fixture.app),
                { scope: 'project:read' }
            )
            const requestId = new URL(
                authorizeResponse.headers.get('location') ?? ''
            ).searchParams.get('request_id')!
            const binding = bindingCookieOf(authorizeResponse)
            const read = async (path: string) =>
                (
                    await fixture.app.handle(
                        new Request(`${baseURL}${path}`, {
                            headers: { cookie: `${fixture.cookie}; ${binding}` },
                        })
                    )
                ).json()
            const { projects } = (await read('/api/projects')) as { projects: { id: string }[] }
            expect(projects.map(({ id }) => id).toSorted()).toEqual(
                [fixture.project, seen].toSorted()
            )
            expect(await read(`/api/oauth/authorize/${requestId}`)).toMatchObject({
                grantableProjectIds: expect.arrayContaining([fixture.project, seen]),
            })
            const refused = await approveConsent(
                fixture,
                requestId,
                { projectIds: [fixture.project, 'not-theirs'], capabilities: ['project:read'] },
                binding
            )
            expect(refused.status).toBe(400)
            expect(await refused.json()).toMatchObject({
                error: { code: 'invalid_project_access', blockers: ['not-theirs'] },
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('shows Studio in its own panel, and in no other place', async () => {
        const fixture = await setup()
        try {
            const id = 'a'.repeat(32)
            const redirect = `https://${id}.chromiumapp.org/`
            const connect = async (redirectTo: string) => {
                const registered = await fixture.app.handle(
                    new Request(`${baseURL}/oauth/register`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            client_name: 'Postdot extension',
                            redirect_uris: [redirectTo],
                            grant_types: ['authorization_code', 'refresh_token'],
                            response_types: ['code'],
                            token_endpoint_auth_method: 'none',
                        }),
                    })
                )
                const { client_id: clientId } = (await registered.json()) as { client_id: string }
                const asked = await authorize(fixture.app, clientId, {
                    scope: 'project:read browser:lend',
                    redirect: redirectTo,
                    resource: baseURL,
                })
                const approved = await approveConsent(
                    fixture,
                    new URL(asked.headers.get('location') ?? '').searchParams.get('request_id')!,
                    {
                        projectIds: [fixture.project],
                        capabilities: ['project:read', 'browser:lend'],
                    },
                    bindingCookieOf(asked)
                )
                const { redirectTo: back } = (await approved.json()) as { redirectTo: string }
                const issued = await tokenRequest(fixture.app, {
                    grant_type: 'authorization_code',
                    code: new URL(back).searchParams.get('code') ?? '',
                    redirect_uri: redirectTo,
                    code_verifier: verifier,
                    client_id: clientId,
                    resource: baseURL,
                })
                return ((await issued.json()) as { access_token: string }).access_token
            }
            const ticketFor = (origin: string, headers: Record<string, string>) =>
                fixture.app.handle(
                    new Request(`${baseURL}/api/extension/studio-frame`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', ...headers },
                        body: JSON.stringify({ origin }),
                    })
                )
            const extension = `chrome-extension://${id}`
            const authorization = `Bearer ${await connect(redirect)}`
            const answer = await ticketFor(extension, { authorization })
            expect(answer.status).toBe(201)
            const { ticket } = (await answer.json()) as { ticket: string }
            const opened = await fixture.app.handle(
                new Request(`${baseURL}/api/extension/studio?ticket=${ticket}`)
            )
            expect(opened.status).toBe(303)
            expect(opened.headers.get('location')).toBe(
                `http://localhost:5173/dashboard?extensionProject=${fixture.project}`
            )
            const holder = async (cookie: string) =>
                (
                    await fixture.app.handle(
                        new Request(`${baseURL}/api/extension/studio-frame`, {
                            headers: { cookie },
                        })
                    )
                ).json()
            const cookie = opened.headers.get('set-cookie') ?? ''
            expect(cookie).toContain('HttpOnly; SameSite=Lax')
            expect(await holder(cookie.split(';')[0]!)).toEqual({ origin: extension })
            expect(await holder('')).toEqual({ origin: null })
            const signUp = await fixture.app.handle(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin: baseURL },
                    body: JSON.stringify({
                        email: 'other@postdot.local',
                        name: 'Somebody else',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            const other = signUp.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
            const held = cookie.split(';')[0]!
            expect(await holder(`${held}; ${fixture.cookie}`)).toEqual({ origin: extension })
            expect(await holder(`${held}; ${other}`)).toEqual({ origin: null })

            // Another extension, a signed-in web page, and an agent that is no extension.
            const stranger = `chrome-extension://${'b'.repeat(32)}`
            expect((await ticketFor(stranger, { authorization })).status).toBe(403)
            expect((await ticketFor(extension, { cookie: fixture.cookie })).status).toBe(403)
            const agent = `Bearer ${await connect(redirectUri)}`
            expect((await ticketFor(extension, { authorization: agent })).status).toBe(403)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
