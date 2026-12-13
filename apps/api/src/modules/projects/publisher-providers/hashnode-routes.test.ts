import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { HashnodeFetcher } from '@postdot/hashnode'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const accessToken = 'hn-test-token-value'
const publicationHost = 'https://blog.example.com/'
const normalizedHost = 'blog.example.com'
const publicationId = 'pub-123'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createHashnodeFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: HashnodeFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Hashnode request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(hashnodeFetcher?: HashnodeFetcher) {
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
        ...(hashnodeFetcher === undefined ? {} : { hashnodeFetcher }),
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

async function createHashnodeChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Hashnode project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Blog', profile: 'hashnode' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('hashnode')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function publicationResponse() {
    return jsonResponse({
        data: {
            publication: {
                id: publicationId,
                title: 'Field Notes',
                url: 'https://blog.example.com/',
                members: {
                    edges: [{ node: { role: 'OWNER', user: { id: 'user-1' } } }],
                },
            },
            me: {
                id: 'user-1',
                username: 'writer',
                name: 'A Writer',
                publications: { edges: [] },
            },
        },
    })
}

describe('Hashnode publisher connection routes', () => {
    it('verifies the publication and stores a project-owned access token without exposing it', async () => {
        const hashnode = createHashnodeFetcher([publicationResponse()])
        const { app, database } = await createFixture(hashnode.fetcher)

        try {
            const cookie = await signUp(app, 'hashnode-operator@postdot.local')
            const { projectId, channelId } = await createHashnodeChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/hashnode/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ publicationHost, accessToken }) }
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'hashnode',
                providerId: 'hashnode',
                endpointUrl: normalizedHost,
                destination: { type: 'account', id: publicationId, name: 'Field Notes' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(hashnode.calls[0]?.input)).toBe('https://gql-beta.hashnode.com')
            const headers = new Headers(hashnode.calls[0]?.init?.headers)
            expect(headers.get('authorization')).toBe(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed publication hosts and access tokens without calling Hashnode', async () => {
        const hashnode = createHashnodeFetcher([])
        const { app, database } = await createFixture(hashnode.fetcher)

        try {
            const cookie = await signUp(app, 'hashnode-invalid@postdot.local')
            const { projectId, channelId } = await createHashnodeChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/hashnode/connect`

            const badHost = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: JSON.stringify({ publicationHost: 'not a host', accessToken }),
            })
            expect(badHost.status).toBe(400)
            expect(await badHost.json()).toMatchObject({
                error: { code: 'invalid_publication_host' },
            })

            const badKey = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: JSON.stringify({ publicationHost, accessToken: 'has space' }),
            })
            expect(badKey.status).toBe(400)
            expect(await badKey.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
            expect(hashnode.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected access token to a client error', async () => {
        const hashnode = createHashnodeFetcher([jsonResponse({ message: 'unauthorized' }, 401)])
        const { app, database } = await createFixture(hashnode.fetcher)

        try {
            const cookie = await signUp(app, 'hashnode-rejected@postdot.local')
            const { projectId, channelId } = await createHashnodeChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/hashnode/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ publicationHost, accessToken }) }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reconnects a channel after its credential requires reconnection', async () => {
        const hashnode = createHashnodeFetcher([publicationResponse(), publicationResponse()])
        const { app, database, publisher } = await createFixture(hashnode.fetcher)

        try {
            const cookie = await signUp(app, 'hashnode-reconnect@postdot.local')
            const { projectId, channelId } = await createHashnodeChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/hashnode/connect`
            const initial = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: JSON.stringify({ publicationHost, accessToken }),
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
                body: JSON.stringify({ publicationHost, accessToken }),
            })
            expect(reconnected.status).toBe(200)
            expect(await reconnected.json()).toMatchObject({
                connection: { kind: 'hashnode', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects a publication the account does not belong to', async () => {
        const hashnode = createHashnodeFetcher([
            jsonResponse({
                data: {
                    publication: {
                        id: publicationId,
                        title: 'Field Notes',
                        url: 'https://blog.example.com/',
                        members: {
                            edges: [{ node: { role: 'AUTHOR', user: { id: 'someone-else' } } }],
                        },
                    },
                    me: {
                        id: 'user-1',
                        username: 'writer',
                        name: 'A Writer',
                        publications: { edges: [] },
                    },
                },
            }),
        ])
        const { app, database } = await createFixture(hashnode.fetcher)

        try {
            const cookie = await signUp(app, 'hashnode-not-member@postdot.local')
            const { projectId, channelId } = await createHashnodeChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/hashnode/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ publicationHost, accessToken }) }
            )
            expect(response.status).toBe(403)
            expect(await response.json()).toMatchObject({
                error: { code: 'publication_access_denied' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a Hashnode Pro paywall error to a permission error, not a bad token', async () => {
        const hashnode = createHashnodeFetcher([
            jsonResponse(
                {
                    errors: [
                        {
                            message: 'Publication does not have an active Pro plan',
                            extensions: { code: 'FORBIDDEN' },
                        },
                    ],
                },
                200
            ),
        ])
        const { app, database } = await createFixture(hashnode.fetcher)

        try {
            const cookie = await signUp(app, 'hashnode-pro@postdot.local')
            const { projectId, channelId } = await createHashnodeChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/hashnode/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ publicationHost, accessToken }) }
            )
            expect(response.status).toBe(403)
            const body = await response.json()
            expect(body).toMatchObject({ error: { code: 'publication_access_denied' } })
            expect(JSON.stringify(body)).not.toContain(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reports a redirected endpoint as unavailable, not as a bad token', async () => {
        const hashnode = createHashnodeFetcher([
            jsonResponse({ message: 'Moved Permanently' }, 301),
        ])
        const { app, database } = await createFixture(hashnode.fetcher)

        try {
            const cookie = await signUp(app, 'hashnode-redirect@postdot.local')
            const { projectId, channelId } = await createHashnodeChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/hashnode/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ publicationHost, accessToken }) }
            )
            expect(response.status).toBe(503)
            expect(await response.json()).toMatchObject({
                error: { code: 'provider_unavailable' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Hashnode', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/hashnode/connect',
                '',
                { method: 'POST', body: JSON.stringify({ publicationHost, accessToken }) }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
