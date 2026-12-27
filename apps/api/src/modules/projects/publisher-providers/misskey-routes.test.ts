import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { MISSKEY_MAX_RESPONSE_BYTES, type MisskeyFetcher } from '@postdot/misskey'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const siteUrl = 'https://social.example.test'
const accessToken = 'test-access-token-123'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createMisskeyFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: MisskeyFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Misskey request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(misskeyFetcher?: MisskeyFetcher) {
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
        ...(misskeyFetcher === undefined ? {} : { misskeyFetcher }),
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

async function createMisskeyChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Misskey project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Notes', profile: 'misskey' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('misskey')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function verifyResponses() {
    return [
        jsonResponse({
            id: 'a1b2c3',
            username: 'paula',
            name: 'Paula Poster',
        }),
    ]
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ siteUrl, accessToken, ...overrides })
}

describe('Misskey publisher connection routes', () => {
    it('verifies the site and stores project-owned credentials without exposing them', async () => {
        const misskey = createMisskeyFetcher(verifyResponses())
        const { app, database } = await createFixture(misskey.fetcher)

        try {
            const cookie = await signUp(app, 'misskey-operator@postdot.local')
            const { projectId, channelId } = await createMisskeyChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'misskey',
                providerId: 'misskey',
                endpointUrl: siteUrl,
                destination: { type: 'account', id: 'a1b2c3', name: 'Paula Poster' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(misskey.calls[0]?.input)).toBe(`${siteUrl}/api/i`)
            const sentBody = JSON.parse(String(misskey.calls[0]?.init?.body)) as Record<
                string,
                unknown
            >
            expect(sentBody).toEqual({ i: accessToken })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed server URLs and access tokens without calling Misskey', async () => {
        const misskey = createMisskeyFetcher([])
        const { app, database } = await createFixture(misskey.fetcher)

        try {
            const cookie = await signUp(app, 'misskey-invalid@postdot.local')
            const { projectId, channelId } = await createMisskeyChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`

            const badSite = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ siteUrl: 'http://social.example.test' }),
            })
            expect(badSite.status).toBe(400)
            expect(await badSite.json()).toMatchObject({ error: { code: 'invalid_site_url' } })

            const withPath = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ siteUrl: 'https://social.example.test/misskey' }),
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
            expect(misskey.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected access token to a client error', async () => {
        const misskey = createMisskeyFetcher([
            jsonResponse(
                {
                    error: {
                        code: 'AUTHENTICATION_FAILED',
                        message: 'Authentication failed.',
                        id: 'err-1',
                    },
                },
                401
            ),
        ])
        const { app, database } = await createFixture(misskey.fetcher)

        try {
            const cookie = await signUp(app, 'misskey-rejected@postdot.local')
            const { projectId, channelId } = await createMisskeyChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`,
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

    it('maps a forbidden response to a forbidden error instead of invalid credentials', async () => {
        const misskey = createMisskeyFetcher([
            jsonResponse(
                {
                    error: {
                        code: 'ACCESS_DENIED',
                        message: 'Access denied.',
                        id: 'err-1',
                    },
                },
                403
            ),
        ])
        const { app, database } = await createFixture(misskey.fetcher)

        try {
            const cookie = await signUp(app, 'misskey-forbidden@postdot.local')
            const { projectId, channelId } = await createMisskeyChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(403)
            const forbiddenBody = (await response.json()) as {
                error: { code: string; message: string }
            }
            expect(forbiddenBody.error.code).toBe('site_access_denied')
            expect(forbiddenBody.error.message).toContain('read:account')
            expect(forbiddenBody.error.message).toContain('write:notes')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps an unreachable Misskey API to a distinct client error instead of invalid credentials', async () => {
        const misskey = createMisskeyFetcher([
            jsonResponse({ error: { code: 'NOT_FOUND', message: 'Not found.', id: 'err-1' } }, 404),
        ])
        const { app, database } = await createFixture(misskey.fetcher)

        try {
            const cookie = await signUp(app, 'misskey-unreachable@postdot.local')
            const { projectId, channelId } = await createMisskeyChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`,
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

    it('maps a redirecting server to provider unavailable instead of invalid credentials', async () => {
        const misskey = createMisskeyFetcher([new Response(null, { status: 302 })])
        const { app, database } = await createFixture(misskey.fetcher)

        try {
            const cookie = await signUp(app, 'misskey-redirect@postdot.local')
            const { projectId, channelId } = await createMisskeyChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`,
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

    it('verifies an account whose /api/i response exceeds the default 64 KiB limit', async () => {
        expect(MISSKEY_MAX_RESPONSE_BYTES).toBe(262_144)
        const accountBody = JSON.stringify({
            id: 'a1b2c3',
            username: 'paula',
            name: 'Paula Poster',
            pinnedNotes: [{ id: 'note-pin', text: 'x'.repeat(140_000) }],
        })
        expect(new TextEncoder().encode(accountBody).length).toBeGreaterThan(128 * 1024)
        const server = Bun.serve({
            port: 0,
            fetch(request) {
                if (new URL(request.url).pathname !== '/api/i') {
                    return new Response(null, { status: 404 })
                }
                return new Response(accountBody, {
                    headers: { 'content-type': 'application/json' },
                })
            },
        })
        const port = server.port
        if (port === undefined) throw new Error('The local test server did not expose a port')
        const localSiteUrl = `http://127.0.0.1:${port}`
        const privateDestinations = [
            { kind: 'cidr', cidr: '127.0.0.0/8', port, schemes: ['http'] },
        ] as const

        try {
            const defaultLimit = await createFixture(
                createNetworkControlledFetcher({ privateDestinations })
            )
            try {
                const cookie = await signUp(defaultLimit.app, 'misskey-big-default@postdot.local')
                const { projectId, channelId } = await createMisskeyChannel(
                    defaultLimit.app,
                    cookie
                )
                const response = await jsonRequest(
                    defaultLimit.app,
                    `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`,
                    cookie,
                    {
                        method: 'POST',
                        body: JSON.stringify({ siteUrl: localSiteUrl, accessToken }),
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
                    maxResponseBytes: MISSKEY_MAX_RESPONSE_BYTES,
                })
            )
            try {
                const cookie = await signUp(raisedLimit.app, 'misskey-big-raised@postdot.local')
                const { projectId, channelId } = await createMisskeyChannel(raisedLimit.app, cookie)
                const response = await jsonRequest(
                    raisedLimit.app,
                    `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`,
                    cookie,
                    {
                        method: 'POST',
                        body: JSON.stringify({ siteUrl: localSiteUrl, accessToken }),
                    }
                )
                expect(response.status).toBe(200)
                expect(await response.json()).toMatchObject({
                    connection: {
                        kind: 'misskey',
                        endpointUrl: localSiteUrl,
                        destination: {
                            type: 'account',
                            id: 'a1b2c3',
                            name: 'Paula Poster',
                        },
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
        const misskey = createMisskeyFetcher([...verifyResponses(), ...verifyResponses()])
        const { app, database, publisher } = await createFixture(misskey.fetcher)

        try {
            const cookie = await signUp(app, 'misskey-reconnect@postdot.local')
            const { projectId, channelId } = await createMisskeyChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/misskey/connect`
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
                connection: { kind: 'misskey', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Misskey', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/misskey/connect',
                '',
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
