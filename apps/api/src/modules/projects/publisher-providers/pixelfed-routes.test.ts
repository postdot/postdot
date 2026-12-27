import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { PIXELFED_MAX_RESPONSE_BYTES, type PixelfedFetcher } from '@postdot/pixelfed'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const instanceUrl = 'https://photos.example.test'
const accessToken = 'test-access-token-123'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createPixelfedFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: PixelfedFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Pixelfed request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(pixelfedFetcher?: PixelfedFetcher) {
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey,
        publisherEncryptionKeyId: 'test-v1',
    })
    const auth = createAuth(database, { baseURL, secret })
    const notifications = createNotificationStore(database, { now: () => now + 1_000 })
    const app = createApp({
        auth,
        database,
        publisher,
        manualStore: { now: () => now },
        notifications,
        ...(pixelfedFetcher === undefined ? {} : { pixelfedFetcher }),
    })
    return { app, database, publisher }
}

async function signUp(app: ReturnType<typeof createApp>, email: string) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name: 'Postdot Operator',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0]
    expect(response.status).toBe(200)
    expect(cookie).toBeDefined()
    return cookie ?? ''
}

async function jsonRequest(
    app: ReturnType<typeof createApp>,
    path: string,
    cookie: string,
    init: RequestInit = {}
) {
    const headers = new Headers(init.headers)
    if (cookie.length > 0) headers.set('cookie', cookie)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
}

async function createPixelfedChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Pixelfed project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Photos', profile: 'pixelfed' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('pixelfed')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function verifyResponses() {
    return [
        jsonResponse({
            id: '7',
            username: 'postdot',
            acct: 'postdot',
            display_name: 'Postdot Photos',
        }),
    ]
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ instanceUrl, accessToken, ...overrides })
}

describe('Pixelfed publisher connection routes', () => {
    it('verifies the installation and stores project-owned credentials without exposing them', async () => {
        const pixelfed = createPixelfedFetcher(verifyResponses())
        const { app, database } = await createFixture(pixelfed.fetcher)

        try {
            const cookie = await signUp(app, 'pixelfed-operator@postdot.local')
            const { projectId, channelId } = await createPixelfedChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'pixelfed',
                providerId: 'pixelfed',
                endpointUrl: instanceUrl,
                destination: { type: 'account', id: '7', name: 'Postdot Photos' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(pixelfed.calls[0]?.input)).toBe(
                `${instanceUrl}/api/v1/accounts/verify_credentials`
            )
            expect(pixelfed.calls[0]?.init?.method).toBe('GET')
            expect(pixelfed.calls[0]?.init?.redirect).toBe('error')
            const headers = new Headers(pixelfed.calls[0]?.init?.headers)
            expect(headers.get('authorization')).toBe(`Bearer ${accessToken}`)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed installation URLs and access tokens without calling Pixelfed', async () => {
        const pixelfed = createPixelfedFetcher([])
        const { app, database } = await createFixture(pixelfed.fetcher)

        try {
            const cookie = await signUp(app, 'pixelfed-invalid@postdot.local')
            const { projectId, channelId } = await createPixelfedChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`

            for (const invalidInstanceUrl of [
                'http://photos.example.test',
                'https://user:secret@photos.example.test',
                'https://169.254.169.254',
                'https://metadata.google.internal',
            ]) {
                const badInstallation = await jsonRequest(app, path, cookie, {
                    method: 'POST',
                    body: connectBody({ instanceUrl: invalidInstanceUrl }),
                })
                expect(badInstallation.status).toBe(400)
                expect(await badInstallation.json()).toMatchObject({
                    error: { code: 'invalid_instance_url' },
                })
            }

            const withPath = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ instanceUrl: 'https://photos.example.test/p/postdot' }),
            })
            expect(withPath.status).toBe(400)
            expect(await withPath.json()).toMatchObject({
                error: { code: 'endpoint_path_not_supported' },
            })

            const badToken = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ accessToken: 'has space' }),
            })
            expect(badToken.status).toBe(400)
            expect(await badToken.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
            expect(pixelfed.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected access token to a client error', async () => {
        const pixelfed = createPixelfedFetcher([jsonResponse({ error: 'Unauthorized' }, 401)])
        const { app, database } = await createFixture(pixelfed.fetcher)

        try {
            const cookie = await signUp(app, 'pixelfed-rejected@postdot.local')
            const { projectId, channelId } = await createPixelfedChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a forbidden response to a permission error instead of invalid credentials', async () => {
        const pixelfed = createPixelfedFetcher([jsonResponse({ error: 'Insufficient scope' }, 403)])
        const { app, database } = await createFixture(pixelfed.fetcher)

        try {
            const cookie = await signUp(app, 'pixelfed-forbidden@postdot.local')
            const { projectId, channelId } = await createPixelfedChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(403)
            expect(await response.json()).toMatchObject({
                error: { code: 'installation_access_denied' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps an unreachable Pixelfed API to a distinct client error', async () => {
        const pixelfed = createPixelfedFetcher([jsonResponse({ error: 'Not found' }, 404)])
        const { app, database } = await createFixture(pixelfed.fetcher)

        try {
            const cookie = await signUp(app, 'pixelfed-unreachable@postdot.local')
            const { projectId, channelId } = await createPixelfedChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'api_unreachable' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a redirecting installation to provider unavailable', async () => {
        const pixelfed = createPixelfedFetcher([new Response(null, { status: 302 })])
        const { app, database } = await createFixture(pixelfed.fetcher)

        try {
            const cookie = await signUp(app, 'pixelfed-redirect@postdot.local')
            const { projectId, channelId } = await createPixelfedChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(503)
            expect(await response.json()).toMatchObject({
                error: { code: 'provider_unavailable' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('verifies an account beyond the default outbound response limit', async () => {
        expect(PIXELFED_MAX_RESPONSE_BYTES).toBe(262_144)
        const accountBody = JSON.stringify({
            id: '7',
            username: 'postdot',
            acct: 'postdot',
            display_name: 'Postdot Photos',
            note: 'x'.repeat(140_000),
        })
        expect(new TextEncoder().encode(accountBody).length).toBeGreaterThan(128 * 1024)
        const server = Bun.serve({
            port: 0,
            fetch(request) {
                if (new URL(request.url).pathname !== '/api/v1/accounts/verify_credentials') {
                    return new Response(null, { status: 404 })
                }
                return new Response(accountBody, {
                    headers: { 'content-type': 'application/json' },
                })
            },
        })
        const port = server.port
        if (port === undefined) throw new Error('The local test server did not expose a port')
        const localInstanceUrl = `http://127.0.0.1:${port}`
        const privateDestinations = [
            { kind: 'cidr', cidr: '127.0.0.0/8', port, schemes: ['http'] },
        ] as const

        try {
            const defaultLimit = await createFixture(
                createNetworkControlledFetcher({ privateDestinations })
            )
            try {
                const cookie = await signUp(defaultLimit.app, 'pixelfed-big-default@postdot.local')
                const { projectId, channelId } = await createPixelfedChannel(
                    defaultLimit.app,
                    cookie
                )
                const response = await jsonRequest(
                    defaultLimit.app,
                    `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`,
                    cookie,
                    {
                        method: 'POST',
                        body: JSON.stringify({ instanceUrl: localInstanceUrl, accessToken }),
                    }
                )
                expect(response.status).toBe(503)
                expect(await response.json()).toMatchObject({
                    error: { code: 'provider_unavailable' },
                })
            } finally {
                await closeTestDatabase(defaultLimit.database)
            }

            const raisedLimit = await createFixture(
                createNetworkControlledFetcher({
                    privateDestinations,
                    maxResponseBytes: PIXELFED_MAX_RESPONSE_BYTES,
                })
            )
            try {
                const cookie = await signUp(raisedLimit.app, 'pixelfed-big-raised@postdot.local')
                const { projectId, channelId } = await createPixelfedChannel(
                    raisedLimit.app,
                    cookie
                )
                const response = await jsonRequest(
                    raisedLimit.app,
                    `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`,
                    cookie,
                    {
                        method: 'POST',
                        body: JSON.stringify({ instanceUrl: localInstanceUrl, accessToken }),
                    }
                )
                expect(response.status).toBe(200)
                expect(await response.json()).toMatchObject({
                    connection: {
                        kind: 'pixelfed',
                        endpointUrl: localInstanceUrl,
                        destination: { type: 'account', id: '7', name: 'Postdot Photos' },
                    },
                })
            } finally {
                await closeTestDatabase(raisedLimit.database)
            }
        } finally {
            void server.stop()
        }
    })

    it('reconnects a channel after its credential requires reconnection', async () => {
        const pixelfed = createPixelfedFetcher([...verifyResponses(), ...verifyResponses()])
        const { app, database, publisher } = await createFixture(pixelfed.fetcher)

        try {
            const cookie = await signUp(app, 'pixelfed-reconnect@postdot.local')
            const { projectId, channelId } = await createPixelfedChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/pixelfed/connect`
            const initial = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody(),
            })
            expect(initial.status).toBe(200)
            const initialBody = (await initial.json()) as {
                connection: { credentialId: string }
            }

            await publisher.credentialStore.markPublisherCredentialReconnectRequired(
                projectId,
                initialBody.connection.credentialId
            )

            const reconnected = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody(),
            })
            expect(reconnected.status).toBe(200)
            expect(await reconnected.json()).toMatchObject({
                connection: { kind: 'pixelfed', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Pixelfed', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/pixelfed/connect',
                '',
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
