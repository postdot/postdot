import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { MediumFetcher } from '@postdot/medium'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const accessToken = 'medium-test-access-token'
const userId = 'user123'
const publicationId = 'pub456'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createMediumFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: MediumFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Medium request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(mediumFetcher?: MediumFetcher) {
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
        ...(mediumFetcher === undefined ? {} : { mediumFetcher }),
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

async function createMediumChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Medium project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Announcements', profile: 'medium' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('medium')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function verifyResponses() {
    return [
        jsonResponse({
            data: {
                id: userId,
                username: 'annwriter',
                name: 'Ann Writer',
                url: 'https://medium.com/@annwriter',
            },
        }),
    ]
}

function publicationResponses() {
    return [
        ...verifyResponses(),
        jsonResponse({
            data: [
                {
                    id: publicationId,
                    name: 'Postdot Journal',
                    url: 'https://medium.com/postdot-journal',
                },
            ],
        }),
    ]
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ accessToken, ...overrides })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/medium/connect`
}

describe('Medium publisher connection routes', () => {
    it('verifies the token via /me and stores the account on the destination without exposing the token', async () => {
        const medium = createMediumFetcher(verifyResponses())
        const { app, database } = await createFixture(medium.fetcher)

        try {
            const cookie = await signUp(app, 'medium-operator@postdot.local')
            const { projectId, channelId } = await createMediumChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'medium',
                providerId: 'medium',
                destination: { type: 'account', id: userId, name: 'annwriter' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(medium.calls[0]?.input)).toBe('https://api.medium.com/v1/me')
            const headers = new Headers(medium.calls[0]?.init?.headers)
            expect(headers.get('authorization')).toBe(`Bearer ${accessToken}`)
            expect(headers.get('user-agent')).toContain('Postdot/')
            expect(medium.calls).toHaveLength(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('stores a verified publication on an organization destination', async () => {
        const medium = createMediumFetcher(publicationResponses())
        const { app, database } = await createFixture(medium.fetcher)

        try {
            const cookie = await signUp(app, 'medium-publication@postdot.local')
            const { projectId, channelId } = await createMediumChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody({ publicationId }),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'medium',
                destination: { type: 'organization', id: publicationId, name: 'Postdot Journal' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)
            expect(String(medium.calls[1]?.input)).toBe(
                `https://api.medium.com/v1/users/${userId}/publications`
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed tokens and publication IDs without calling Medium', async () => {
        const medium = createMediumFetcher([])
        const { app, database } = await createFixture(medium.fetcher)

        try {
            const cookie = await signUp(app, 'medium-invalid@postdot.local')
            const { projectId, channelId } = await createMediumChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const badToken = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ accessToken: 'has space' }),
            })
            expect(badToken.status).toBe(400)
            expect(await badToken.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })

            const badPublication = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ publicationId: 'has space' }),
            })
            expect(badPublication.status).toBe(400)
            expect(await badPublication.json()).toMatchObject({
                error: { code: 'invalid_publication' },
            })
            expect(medium.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected access token to a client error', async () => {
        const medium = createMediumFetcher([
            jsonResponse({ errors: [{ message: 'Unauthorized', code: 401 }] }, 401),
        ])
        const { app, database } = await createFixture(medium.fetcher)

        try {
            const cookie = await signUp(app, 'medium-rejected@postdot.local')
            const { projectId, channelId } = await createMediumChannel(app, cookie)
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

    it('maps a publication the account does not belong to as forbidden', async () => {
        const medium = createMediumFetcher(publicationResponses())
        const { app, database } = await createFixture(medium.fetcher)

        try {
            const cookie = await signUp(app, 'medium-notmember@postdot.local')
            const { projectId, channelId } = await createMediumChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody({ publicationId: 'pub-other' }),
            })

            expect(response.status).toBe(403)
            const body = (await response.json()) as { error: { code: string; message: string } }
            expect(body.error.code).toBe('insufficient_permissions')
            expect(body.error.message).toContain('does not belong')
            expect(JSON.stringify(body)).not.toContain(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a missing publication lookup to a client error', async () => {
        const medium = createMediumFetcher([
            verifyResponses()[0]!,
            jsonResponse({ errors: [{ message: 'Not Found', code: 404 }] }, 404),
        ])
        const { app, database } = await createFixture(medium.fetcher)

        try {
            const cookie = await signUp(app, 'medium-missing@postdot.local')
            const { projectId, channelId } = await createMediumChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody({ publicationId }),
            })

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ error: { code: 'invalid_publication' } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reconnects a channel after its credential requires reconnection', async () => {
        const medium = createMediumFetcher([...verifyResponses(), ...verifyResponses()])
        const { app, database, publisher } = await createFixture(medium.fetcher)

        try {
            const cookie = await signUp(app, 'medium-reconnect@postdot.local')
            const { projectId, channelId } = await createMediumChannel(app, cookie)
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
                connection: { kind: 'medium', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Medium', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/medium/connect',
                '',
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
