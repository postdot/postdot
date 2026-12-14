import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { RedditFetcher } from '@postdot/reddit'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const accessToken = 'reddit-test-access-token'
const subreddit = 'postdot'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createRedditFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: RedditFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Reddit request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(redditFetcher?: RedditFetcher) {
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
        ...(redditFetcher === undefined ? {} : { redditFetcher }),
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

async function createRedditChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Reddit project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Announcements', profile: 'reddit' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('reddit')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function verifyResponses() {
    return [
        jsonResponse({ name: 'postdot_bot', id: 't2_abc123' }),
        jsonResponse({
            kind: 't5',
            data: {
                display_name: subreddit,
                display_name_prefixed: `r/${subreddit}`,
                subreddit_type: 'public',
                quarantine: false,
            },
        }),
    ]
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ accessToken, subreddit, ...overrides })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/reddit/connect`
}

describe('Reddit publisher connection routes', () => {
    it('verifies the token and subreddit and stores the subreddit on the destination without exposing the token', async () => {
        const reddit = createRedditFetcher(verifyResponses())
        const { app, database } = await createFixture(reddit.fetcher)

        try {
            const cookie = await signUp(app, 'reddit-operator@postdot.local')
            const { projectId, channelId } = await createRedditChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'reddit',
                providerId: 'reddit',
                destination: { type: 'channel', id: subreddit, name: `r/${subreddit}` },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(reddit.calls[0]?.input)).toBe('https://oauth.reddit.com/api/v1/me')
            const headers = new Headers(reddit.calls[0]?.init?.headers)
            expect(headers.get('authorization')).toBe(`Bearer ${accessToken}`)
            expect(headers.get('user-agent')).toContain('postdot/')
            expect(String(reddit.calls[1]?.input)).toBe(
                `https://oauth.reddit.com/r/${subreddit}/about`
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed tokens and subreddit names without calling Reddit', async () => {
        const reddit = createRedditFetcher([])
        const { app, database } = await createFixture(reddit.fetcher)

        try {
            const cookie = await signUp(app, 'reddit-invalid@postdot.local')
            const { projectId, channelId } = await createRedditChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const badToken = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ accessToken: 'has space' }),
            })
            expect(badToken.status).toBe(400)
            expect(await badToken.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })

            const badSubreddit = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ subreddit: 'bad-name!' }),
            })
            expect(badSubreddit.status).toBe(400)
            expect(await badSubreddit.json()).toMatchObject({
                error: { code: 'invalid_subreddit' },
            })
            expect(reddit.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected access token to a client error', async () => {
        const reddit = createRedditFetcher([
            jsonResponse({ message: 'Unauthorized', error: 401 }, 401),
        ])
        const { app, database } = await createFixture(reddit.fetcher)

        try {
            const cookie = await signUp(app, 'reddit-rejected@postdot.local')
            const { projectId, channelId } = await createRedditChannel(app, cookie)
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

    it('maps a quarantined subreddit to forbidden', async () => {
        const reddit = createRedditFetcher([
            verifyResponses()[0]!,
            jsonResponse({
                kind: 't5',
                data: {
                    display_name: subreddit,
                    display_name_prefixed: `r/${subreddit}`,
                    subreddit_type: 'public',
                    quarantine: true,
                },
            }),
        ])
        const { app, database } = await createFixture(reddit.fetcher)

        try {
            const cookie = await signUp(app, 'reddit-quarantined@postdot.local')
            const { projectId, channelId } = await createRedditChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(403)
            const body = (await response.json()) as { error: { code: string; message: string } }
            expect(body.error.code).toBe('insufficient_permissions')
            expect(body.error.message).toContain('quarantined')
            expect(JSON.stringify(body)).not.toContain(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a missing subreddit to a client error', async () => {
        const reddit = createRedditFetcher([
            verifyResponses()[0]!,
            jsonResponse({ message: 'Not Found', error: 404 }, 404),
        ])
        const { app, database } = await createFixture(reddit.fetcher)

        try {
            const cookie = await signUp(app, 'reddit-missing@postdot.local')
            const { projectId, channelId } = await createRedditChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ error: { code: 'invalid_subreddit' } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reconnects a channel after its credential requires reconnection', async () => {
        const reddit = createRedditFetcher([...verifyResponses(), ...verifyResponses()])
        const { app, database, publisher } = await createFixture(reddit.fetcher)

        try {
            const cookie = await signUp(app, 'reddit-reconnect@postdot.local')
            const { projectId, channelId } = await createRedditChannel(app, cookie)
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
                connection: { kind: 'reddit', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Reddit', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/reddit/connect',
                '',
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
