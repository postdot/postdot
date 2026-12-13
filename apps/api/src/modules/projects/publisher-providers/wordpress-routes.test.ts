import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { WordPressFetcher } from '@postdot/wordpress'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const siteUrl = 'https://blog.example.test'
const username = 'editor'
const applicationPassword = 'correct horse battery staple'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createWordPressFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: WordPressFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected WordPress request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(wordpressFetcher?: WordPressFetcher) {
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
        ...(wordpressFetcher === undefined ? {} : { wordpressFetcher }),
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

async function createWordPressChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'WordPress project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Blog', profile: 'wordpress' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('wordpress')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function verifyResponses() {
    return [
        jsonResponse({
            id: 42,
            name: 'Paula Editor',
            slug: 'paula',
            capabilities: { edit_posts: true, publish_posts: true },
        }),
        jsonResponse({ name: 'Field Notes', url: siteUrl }),
    ]
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ siteUrl, username, applicationPassword, ...overrides })
}

describe('WordPress publisher connection routes', () => {
    it('verifies the site and stores project-owned credentials without exposing them', async () => {
        const wordpress = createWordPressFetcher(verifyResponses())
        const { app, database } = await createFixture(wordpress.fetcher)

        try {
            const cookie = await signUp(app, 'wordpress-operator@postdot.local')
            const { projectId, channelId } = await createWordPressChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/wordpress/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'wordpress',
                providerId: 'wordpress',
                endpointUrl: siteUrl,
                destination: { type: 'account', id: '42', name: 'Field Notes' },
            })
            expect(JSON.stringify(body)).not.toContain(applicationPassword)

            expect(String(wordpress.calls[0]?.input)).toBe(
                `${siteUrl}/wp-json/wp/v2/users/me?context=edit`
            )
            const headers = new Headers(wordpress.calls[0]?.init?.headers)
            expect(headers.get('authorization')).toBe(
                `Basic ${Buffer.from(`${username}:${applicationPassword}`, 'utf8').toString('base64')}`
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed site URLs, usernames and passwords without calling WordPress', async () => {
        const wordpress = createWordPressFetcher([])
        const { app, database } = await createFixture(wordpress.fetcher)

        try {
            const cookie = await signUp(app, 'wordpress-invalid@postdot.local')
            const { projectId, channelId } = await createWordPressChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/wordpress/connect`

            const badSite = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ siteUrl: 'http://blog.example.test' }),
            })
            expect(badSite.status).toBe(400)
            expect(await badSite.json()).toMatchObject({ error: { code: 'invalid_site_url' } })

            const badUsername = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ username: 'user:name' }),
            })
            expect(badUsername.status).toBe(400)
            expect(await badUsername.json()).toMatchObject({ error: { code: 'invalid_username' } })

            const badPassword = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ applicationPassword: '   ' }),
            })
            expect(badPassword.status).toBe(400)
            expect(await badPassword.json()).toMatchObject({
                error: { code: 'invalid_application_password' },
            })
            expect(wordpress.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected application password to a client error', async () => {
        const wordpress = createWordPressFetcher([
            jsonResponse(
                { code: 'rest_not_logged_in', message: 'Not logged in.', data: { status: 401 } },
                401
            ),
        ])
        const { app, database } = await createFixture(wordpress.fetcher)

        try {
            const cookie = await signUp(app, 'wordpress-rejected@postdot.local')
            const { projectId, channelId } = await createWordPressChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/wordpress/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_application_password' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a contributor without publish permission to a forbidden error', async () => {
        const wordpress = createWordPressFetcher([
            jsonResponse({
                id: 42,
                name: 'Paula Editor',
                slug: 'paula',
                capabilities: { edit_posts: true, publish_posts: false },
            }),
        ])
        const { app, database } = await createFixture(wordpress.fetcher)

        try {
            const cookie = await signUp(app, 'wordpress-forbidden@postdot.local')
            const { projectId, channelId } = await createWordPressChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/wordpress/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(403)
            expect(await response.json()).toMatchObject({ error: { code: 'site_access_denied' } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps an unreachable REST API to a distinct client error instead of invalid credentials', async () => {
        const wordpress = createWordPressFetcher([
            jsonResponse(
                { code: 'rest_no_route', message: 'No route was found.', data: { status: 404 } },
                404
            ),
        ])
        const { app, database } = await createFixture(wordpress.fetcher)

        try {
            const cookie = await signUp(app, 'wordpress-unreachable@postdot.local')
            const { projectId, channelId } = await createWordPressChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/wordpress/connect`,
                cookie,
                { method: 'POST', body: connectBody() }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'rest_api_unreachable' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a redirecting site to provider unavailable instead of invalid credentials', async () => {
        const wordpress = createWordPressFetcher([new Response(null, { status: 302 })])
        const { app, database } = await createFixture(wordpress.fetcher)

        try {
            const cookie = await signUp(app, 'wordpress-redirect@postdot.local')
            const { projectId, channelId } = await createWordPressChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/wordpress/connect`,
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

    it('reconnects a channel after its credential requires reconnection', async () => {
        const wordpress = createWordPressFetcher([...verifyResponses(), ...verifyResponses()])
        const { app, database, publisher } = await createFixture(wordpress.fetcher)

        try {
            const cookie = await signUp(app, 'wordpress-reconnect@postdot.local')
            const { projectId, channelId } = await createWordPressChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/wordpress/connect`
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
                connection: { kind: 'wordpress', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect WordPress', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/wordpress/connect',
                '',
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
