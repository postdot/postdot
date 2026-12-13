import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { MicropubFetcher } from '@postdot/micropub'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const endpointUrl = 'https://micro.blog/micropub'
const accessToken = 'micropub-access-token-value'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createMicropubFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: MicropubFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Micropub request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(micropubFetcher?: MicropubFetcher) {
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
        ...(micropubFetcher === undefined ? {} : { micropubFetcher }),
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

async function createMicropubChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Micropub project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'IndieWeb blog', profile: 'micropub' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('micropub')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ endpointUrl, accessToken, ...overrides })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/micropub/connect`
}

describe('Micropub publisher connection routes', () => {
    it('verifies via the config query and stores credentials without exposing them', async () => {
        const micropub = createMicropubFetcher([
            jsonResponse({ 'media-endpoint': 'https://micro.blog/media' }),
        ])
        const { app, database } = await createFixture(micropub.fetcher)

        try {
            const cookie = await signUp(app, 'micropub-operator@postdot.local')
            const { projectId, channelId } = await createMicropubChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'micropub',
                providerId: 'micropub',
                endpointUrl,
                destination: {
                    type: 'account',
                    id: `${channelId}:https://micro.blog/micropub`,
                    name: 'micro.blog',
                },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(micropub.calls[0]?.input)).toBe(`${endpointUrl}?q=config`)
            expect(new Headers(micropub.calls[0]?.init?.headers).get('authorization')).toBe(
                `Bearer ${accessToken}`
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed endpoint URLs and tokens without calling Micropub', async () => {
        const micropub = createMicropubFetcher([])
        const { app, database } = await createFixture(micropub.fetcher)

        try {
            const cookie = await signUp(app, 'micropub-invalid@postdot.local')
            const { projectId, channelId } = await createMicropubChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const badEndpoint = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ endpointUrl: 'http://micro.blog/micropub' }),
            })
            expect(badEndpoint.status).toBe(400)
            expect(await badEndpoint.json()).toMatchObject({
                error: { code: 'invalid_endpoint_url' },
            })

            const badToken = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ accessToken: 'has space' }),
            })
            expect(badToken.status).toBe(400)
            expect(await badToken.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
            expect(micropub.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps rejected tokens, missing endpoints and forbidden scopes', async () => {
        const rejected = createMicropubFetcher([jsonResponse({ error: 'invalid_token' }, 401)])
        const first = await createFixture(rejected.fetcher)
        try {
            const cookie = await signUp(first.app, 'micropub-rejected@postdot.local')
            const { projectId, channelId } = await createMicropubChannel(first.app, cookie)
            const response = await jsonRequest(
                first.app,
                connectPath(projectId, channelId),
                cookie,
                {
                    method: 'POST',
                    body: connectBody(),
                }
            )
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
        } finally {
            await closeTestDatabase(first.database)
        }

        const missing = createMicropubFetcher([jsonResponse({}, 404)])
        const second = await createFixture(missing.fetcher)
        try {
            const cookie = await signUp(second.app, 'micropub-missing@postdot.local')
            const { projectId, channelId } = await createMicropubChannel(second.app, cookie)
            const response = await jsonRequest(
                second.app,
                connectPath(projectId, channelId),
                cookie,
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_endpoint_url' },
            })
        } finally {
            await closeTestDatabase(second.database)
        }

        const forbidden = createMicropubFetcher([
            jsonResponse({ error: 'insufficient_scope' }, 403),
        ])
        const third = await createFixture(forbidden.fetcher)
        try {
            const cookie = await signUp(third.app, 'micropub-forbidden@postdot.local')
            const { projectId, channelId } = await createMicropubChannel(third.app, cookie)
            const response = await jsonRequest(
                third.app,
                connectPath(projectId, channelId),
                cookie,
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(403)
            expect(await response.json()).toMatchObject({
                error: { code: 'insufficient_permissions' },
            })
        } finally {
            await closeTestDatabase(third.database)
        }
    })

    it('rejects a second active publisher with 409', async () => {
        const micropub = createMicropubFetcher([jsonResponse({})])
        const { app, database } = await createFixture(micropub.fetcher)

        try {
            const cookie = await signUp(app, 'micropub-duplicate@postdot.local')
            const { projectId, channelId } = await createMicropubChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const first = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody(),
            })
            expect(first.status).toBe(200)

            const second = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody(),
            })
            expect(second.status).toBe(409)
            expect(await second.json()).toMatchObject({
                error: { code: 'publisher_exists' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps separate credentials for two channels on the same endpoint host', async () => {
        const tokenA = 'micropub-token-a-value'
        const tokenB = 'micropub-token-b-value'
        const micropub = createMicropubFetcher([jsonResponse({}), jsonResponse({})])
        const { app, database, publisher } = await createFixture(micropub.fetcher)

        try {
            const cookie = await signUp(app, 'micropub-two-channels@postdot.local')
            const { projectId, channelId: firstChannelId } = await createMicropubChannel(
                app,
                cookie
            )
            const secondChannelResponse = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({ name: 'Second blog', profile: 'micropub' }),
                }
            )
            expect(secondChannelResponse.status).toBe(201)
            const secondChannelBody = (await secondChannelResponse.json()) as {
                channel: { id: string }
            }
            const secondChannelId = secondChannelBody.channel.id

            const first = await jsonRequest(app, connectPath(projectId, firstChannelId), cookie, {
                method: 'POST',
                body: connectBody({ accessToken: tokenA }),
            })
            expect(first.status).toBe(200)
            const firstBody = (await first.json()) as {
                connection: { credentialId: string }
            }

            const second = await jsonRequest(app, connectPath(projectId, secondChannelId), cookie, {
                method: 'POST',
                body: connectBody({ accessToken: tokenB }),
            })
            expect(second.status).toBe(200)
            const secondBody = (await second.json()) as {
                connection: { credentialId: string }
            }
            expect(secondBody.connection.credentialId).not.toBe(firstBody.connection.credentialId)

            const credentials = (
                await publisher.credentialStore.listPublisherCredentials(projectId)
            ).filter(credential => credential.providerId === 'micropub')
            expect(credentials).toHaveLength(2)
            expect(credentials.map(credential => credential.externalAccountId).sort()).toEqual([
                `${firstChannelId}:${endpointUrl}`,
                `${secondChannelId}:${endpointUrl}`,
            ])

            const firstSecrets = await publisher.credentialStore.resolvePublisherCredentialSecrets(
                projectId,
                firstBody.connection.credentialId
            )
            const secondSecrets = await publisher.credentialStore.resolvePublisherCredentialSecrets(
                projectId,
                secondBody.connection.credentialId
            )
            expect(firstSecrets?.accessToken).toBe(tokenA)
            expect(secondSecrets?.accessToken).toBe(tokenB)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
