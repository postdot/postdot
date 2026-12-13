import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { GhostFetcher } from '@postdot/ghost'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const adminApiKey = `${'0'.repeat(24)}:${'a'.repeat(64)}`
const siteUrl = 'https://blog.example.test'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createGhostFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: GhostFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Ghost request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(ghostFetcher?: GhostFetcher) {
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
        ...(ghostFetcher === undefined ? {} : { ghostFetcher }),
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

async function createGhostChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Ghost project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Blog', profile: 'ghost' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('ghost')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function siteResponse() {
    return jsonResponse({ site: { title: 'Field Notes', url: `${siteUrl}/` } })
}

describe('Ghost publisher connection routes', () => {
    it('verifies the site and stores a project-owned Admin API key without exposing it', async () => {
        const ghost = createGhostFetcher([siteResponse()])
        const { app, database } = await createFixture(ghost.fetcher)

        try {
            const cookie = await signUp(app, 'ghost-operator@postdot.local')
            const { projectId, channelId } = await createGhostChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/ghost/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ siteUrl, adminApiKey }) }
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'ghost',
                providerId: 'ghost',
                endpointUrl: siteUrl,
                destination: { type: 'account', id: siteUrl, name: 'Field Notes' },
            })
            expect(JSON.stringify(body)).not.toContain(adminApiKey)

            expect(String(ghost.calls[0]?.input)).toBe(`${siteUrl}/ghost/api/admin/site/`)
            const headers = new Headers(ghost.calls[0]?.init?.headers)
            expect(headers.get('authorization')?.startsWith('Ghost ')).toBe(true)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed site URLs and Admin API keys without calling Ghost', async () => {
        const ghost = createGhostFetcher([])
        const { app, database } = await createFixture(ghost.fetcher)

        try {
            const cookie = await signUp(app, 'ghost-invalid@postdot.local')
            const { projectId, channelId } = await createGhostChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/ghost/connect`

            const badSite = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: JSON.stringify({ siteUrl: 'http://blog.example.test', adminApiKey }),
            })
            expect(badSite.status).toBe(400)
            expect(await badSite.json()).toMatchObject({ error: { code: 'invalid_site_url' } })

            const badKey = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: JSON.stringify({ siteUrl, adminApiKey: 'not-a-key' }),
            })
            expect(badKey.status).toBe(400)
            expect(await badKey.json()).toMatchObject({
                error: { code: 'invalid_admin_api_key' },
            })
            expect(ghost.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected Admin API key to a client error', async () => {
        const ghost = createGhostFetcher([
            jsonResponse({ errors: [{ message: 'unauthorized' }] }, 401),
        ])
        const { app, database } = await createFixture(ghost.fetcher)

        try {
            const cookie = await signUp(app, 'ghost-rejected@postdot.local')
            const { projectId, channelId } = await createGhostChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/ghost/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ siteUrl, adminApiKey }) }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_admin_api_key' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reconnects a channel after its credential requires reconnection', async () => {
        const ghost = createGhostFetcher([siteResponse(), siteResponse()])
        const { app, database, publisher } = await createFixture(ghost.fetcher)

        try {
            const cookie = await signUp(app, 'ghost-reconnect@postdot.local')
            const { projectId, channelId } = await createGhostChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/ghost/connect`
            const initial = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: JSON.stringify({ siteUrl, adminApiKey }),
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
                body: JSON.stringify({ siteUrl, adminApiKey }),
            })
            expect(reconnected.status).toBe(200)
            expect(await reconnected.json()).toMatchObject({
                connection: { kind: 'ghost', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Ghost', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/ghost/connect',
                '',
                { method: 'POST', body: JSON.stringify({ siteUrl, adminApiKey }) }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
