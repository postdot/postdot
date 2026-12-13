import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { MatrixFetcher } from '@postdot/matrix'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const accessToken = '[REDACTED]'
const homeserverUrl = 'https://matrix.example.test'
const roomId = '!abc123:matrix.example.test'
const userId = '@postdot:matrix.example.test'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createMatrixFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: MatrixFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Matrix request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(matrixFetcher?: MatrixFetcher) {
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
        ...(matrixFetcher === undefined ? {} : { matrixFetcher }),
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

async function createMatrixChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Matrix project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Alerts', profile: 'matrix' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('matrix')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function verifyResponses() {
    return [
        jsonResponse({ user_id: userId }),
        jsonResponse({ membership: 'join', type: 'm.room.member', state_key: userId }),
        matrixError('M_NOT_FOUND', 404),
        jsonResponse({ name: 'Announcements' }),
    ]
}

function matrixError(errcode: string, status: number): Response {
    return jsonResponse({ errcode, error: 'Matrix error' }, status)
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ homeserverUrl, roomId, accessToken, ...overrides })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/matrix/connect`
}

describe('Matrix publisher connection routes', () => {
    it('verifies the token and room and stores project-owned credentials without exposing them', async () => {
        const matrix = createMatrixFetcher(verifyResponses())
        const { app, database } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-operator@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'matrix',
                providerId: 'matrix',
                endpointUrl: homeserverUrl,
                destination: { type: 'channel', id: roomId, name: 'Announcements' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(matrix.calls[0]?.input)).toBe(
                `${homeserverUrl}/_matrix/client/v3/account/whoami`
            )
            expect(new Headers(matrix.calls[0]?.init?.headers).get('authorization')).toBe(
                `Bearer ${accessToken}`
            )
            expect(String(matrix.calls[1]?.input)).toBe(
                `${homeserverUrl}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state/m.room.member/${encodeURIComponent(userId)}`
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed homeserver URLs, room IDs and tokens without calling Matrix', async () => {
        const matrix = createMatrixFetcher([])
        const { app, database } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-invalid@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const badHomeserver = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ homeserverUrl: 'http://matrix.example.test' }),
            })
            expect(badHomeserver.status).toBe(400)
            expect(await badHomeserver.json()).toMatchObject({
                error: { code: 'invalid_homeserver_url' },
            })

            const badRoom = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ roomId: 'general' }),
            })
            expect(badRoom.status).toBe(400)
            expect(await badRoom.json()).toMatchObject({
                error: { code: 'invalid_destination' },
            })

            const badToken = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ accessToken: 'has space' }),
            })
            expect(badToken.status).toBe(400)
            expect(await badToken.json()).toMatchObject({
                error: { code: 'invalid_connection' },
            })
            expect(matrix.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected access token to a client error', async () => {
        const matrix = createMatrixFetcher([matrixError('M_UNKNOWN_TOKEN', 401)])
        const { app, database } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-rejected@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ error: { code: 'invalid_token' } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a room the account has not joined to forbidden with join guidance', async () => {
        const matrix = createMatrixFetcher([
            jsonResponse({ user_id: userId }),
            matrixError('M_FORBIDDEN', 403),
        ])
        const { app, database } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-forbidden@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(403)
            const body = (await response.json()) as { error: { code: string; message: string } }
            expect(body.error.code).toBe('insufficient_permissions')
            expect(body.error.message).toContain('join the room')
            expect(JSON.stringify(body)).not.toContain(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a room without a membership event to forbidden with join guidance', async () => {
        const matrix = createMatrixFetcher([
            jsonResponse({ user_id: userId }),
            matrixError('M_NOT_FOUND', 404),
        ])
        const { app, database } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-missing@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(403)
            const body = (await response.json()) as { error: { code: string; message: string } }
            expect(body.error.code).toBe('insufficient_permissions')
            expect(body.error.message).toContain('join the room')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('connects a room version 12 room ID without a server name', async () => {
        const matrix = createMatrixFetcher(verifyResponses())
        const { app, database } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-v12@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody({ roomId: '!abc123v12' }),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'matrix',
                destination: { type: 'channel', id: '!abc123v12', name: 'Announcements' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects an end-to-end encrypted room with a client error', async () => {
        const matrix = createMatrixFetcher([
            jsonResponse({ user_id: userId }),
            jsonResponse({ membership: 'join', type: 'm.room.member', state_key: userId }),
            jsonResponse({ algorithm: 'm.room.v1' }),
        ])
        const { app, database } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-encrypted@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(400)
            const body = (await response.json()) as { error: { code: string; message: string } }
            expect(body.error.code).toBe('invalid_room')
            expect(body.error.message).toContain('encrypted')
            expect(JSON.stringify(body)).not.toContain(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a redirecting homeserver to provider unavailable instead of invalid credentials', async () => {
        const matrix = createMatrixFetcher([new Response(null, { status: 302 })])
        const { app, database } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-redirect@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(503)
            expect(await response.json()).toMatchObject({
                error: { code: 'provider_unavailable' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reconnects a channel after its credential requires reconnection', async () => {
        const matrix = createMatrixFetcher([...verifyResponses(), ...verifyResponses()])
        const { app, database, publisher } = await createFixture(matrix.fetcher)

        try {
            const cookie = await signUp(app, 'matrix-reconnect@postdot.local')
            const { projectId, channelId } = await createMatrixChannel(app, cookie)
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
                connection: { kind: 'matrix', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Matrix', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/matrix/connect',
                '',
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
