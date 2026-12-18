import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { ThreadsFetcher } from '@postdot/threads'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const accessToken = 'threads-access-token-value'
const userId = '17841400008460056'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function metaError(status: number, code: number, message = 'Meta rejected it'): Response {
    return jsonResponse({ error: { message, type: 'OAuthException', code } }, status)
}

function createThreadsFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: ThreadsFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Threads request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(threadsFetcher?: ThreadsFetcher) {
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
        ...(threadsFetcher === undefined ? {} : { threadsFetcher }),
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

async function createThreadsChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Threads project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Updates', profile: 'threads' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('threads')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function verifyResponse(): Response {
    return jsonResponse({
        id: userId,
        username: 'postdot',
        name: 'Postdot',
        threads_profile_picture_url: 'https://media.example.com/avatar.jpg',
    })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/threads/connect`
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ accessToken, ...overrides })
}

describe('Threads publisher connection routes', () => {
    it('verifies the token against /me and stores credentials without exposing them', async () => {
        const threads = createThreadsFetcher([verifyResponse()])
        const { app, database } = await createFixture(threads.fetcher)

        try {
            const cookie = await signUp(app, 'threads-operator@postdot.local')
            const { projectId, channelId } = await createThreadsChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'threads',
                providerId: 'threads',
                endpointUrl: null,
                destination: { type: 'account', id: userId, name: 'postdot' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(threads.calls[0]?.input)).toContain(
                'https://graph.threads.net/v1.0/me?fields='
            )
            expect(new Headers(threads.calls[0]?.init?.headers).get('authorization')).toBe(
                `Bearer ${accessToken}`
            )
            expect(String(threads.calls[0]?.input)).not.toContain(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed tokens without calling Threads', async () => {
        const threads = createThreadsFetcher([])
        const { app, database } = await createFixture(threads.fetcher)

        try {
            const cookie = await signUp(app, 'threads-invalid@postdot.local')
            const { projectId, channelId } = await createThreadsChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody({ accessToken: 'has space' }),
            })
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
            expect(threads.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps an expired token to a client error', async () => {
        const threads = createThreadsFetcher([metaError(400, 190, 'Session has expired')])
        const { app, database } = await createFixture(threads.fetcher)

        try {
            const cookie = await signUp(app, 'threads-expired@postdot.local')
            const { projectId, channelId } = await createThreadsChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a permission denial to forbidden', async () => {
        const threads = createThreadsFetcher([metaError(403, 200, 'Needs threads_content_publish')])
        const { app, database } = await createFixture(threads.fetcher)

        try {
            const cookie = await signUp(app, 'threads-forbidden@postdot.local')
            const { projectId, channelId } = await createThreadsChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })
            expect(response.status).toBe(403)
            expect(await response.json()).toMatchObject({
                error: { code: 'insufficient_permissions' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reconnects a channel after its credential requires reconnection', async () => {
        const threads = createThreadsFetcher([verifyResponse(), verifyResponse()])
        const { app, database, publisher } = await createFixture(threads.fetcher)

        try {
            const cookie = await signUp(app, 'threads-reconnect@postdot.local')
            const { projectId, channelId } = await createThreadsChannel(app, cookie)
            const path = connectPath(projectId, channelId)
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
                connection: { kind: 'threads', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Threads', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/threads/connect',
                '',
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
