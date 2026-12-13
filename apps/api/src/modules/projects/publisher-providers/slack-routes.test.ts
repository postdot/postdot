import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { SlackFetcher } from '@postdot/slack'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const botToken = 'xoxb-test-token-123'
const slackChannelId = 'C0123456789'
const teamUrl = 'https://myteam.slack.com'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createSlackFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: SlackFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Slack request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(slackFetcher?: SlackFetcher) {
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
        ...(slackFetcher === undefined ? {} : { slackFetcher }),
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

async function createSlackChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Slack project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Alerts', profile: 'slack' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('slack')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function verifyResponses() {
    return [
        jsonResponse({
            ok: true,
            team: 'My Team',
            team_id: 'T0123456789',
            user: 'postdot-bot',
            bot_id: 'B0123456789',
            user_id: 'U0123456789',
            url: `${teamUrl}/`,
        }),
        jsonResponse({
            ok: true,
            channel: {
                id: slackChannelId,
                name: 'general',
                is_archived: false,
                is_member: true,
            },
        }),
    ]
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ botToken, channelId: slackChannelId, ...overrides })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/slack/connect`
}

describe('Slack publisher connection routes', () => {
    it('verifies the token and channel and stores project-owned credentials without exposing them', async () => {
        const slack = createSlackFetcher(verifyResponses())
        const { app, database } = await createFixture(slack.fetcher)

        try {
            const cookie = await signUp(app, 'slack-operator@postdot.local')
            const { projectId, channelId } = await createSlackChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'slack',
                providerId: 'slack',
                endpointUrl: teamUrl,
                destination: { type: 'channel', id: slackChannelId, name: 'general' },
            })
            expect(JSON.stringify(body)).not.toContain(botToken)

            expect(String(slack.calls[0]?.input)).toBe('https://slack.com/api/auth.test')
            expect(new Headers(slack.calls[0]?.init?.headers).get('authorization')).toBe(
                `Bearer ${botToken}`
            )
            expect(String(slack.calls[1]?.input)).toBe(
                `https://slack.com/api/conversations.info?channel=${slackChannelId}`
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed bot tokens and channel IDs without calling Slack', async () => {
        const slack = createSlackFetcher([])
        const { app, database } = await createFixture(slack.fetcher)

        try {
            const cookie = await signUp(app, 'slack-invalid@postdot.local')
            const { projectId, channelId } = await createSlackChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const badToken = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ botToken: 'xoxp-123-abc' }),
            })
            expect(badToken.status).toBe(400)
            expect(await badToken.json()).toMatchObject({
                error: { code: 'invalid_connection' },
            })

            const badChannel = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ channelId: 'general' }),
            })
            expect(badChannel.status).toBe(400)
            expect(await badChannel.json()).toMatchObject({
                error: { code: 'invalid_destination' },
            })
            expect(slack.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected bot token to a client error', async () => {
        const slack = createSlackFetcher([jsonResponse({ ok: false, error: 'invalid_auth' })])
        const { app, database } = await createFixture(slack.fetcher)

        try {
            const cookie = await signUp(app, 'slack-rejected@postdot.local')
            const { projectId, channelId } = await createSlackChannel(app, cookie)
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

    it('maps a missing scope to forbidden with the required scopes named', async () => {
        const slack = createSlackFetcher([jsonResponse({ ok: false, error: 'missing_scope' })])
        const { app, database } = await createFixture(slack.fetcher)

        try {
            const cookie = await signUp(app, 'slack-forbidden@postdot.local')
            const { projectId, channelId } = await createSlackChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(403)
            const body = (await response.json()) as { error: { code: string; message: string } }
            expect(body.error.code).toBe('insufficient_permissions')
            expect(body.error.message).toContain('chat:write')
            expect(body.error.message).toContain('channels:read')
            expect(JSON.stringify(body)).not.toContain(botToken)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a bot that has not joined the channel to forbidden with invite guidance', async () => {
        const slack = createSlackFetcher([
            verifyResponses()[0]!,
            jsonResponse({
                ok: true,
                channel: {
                    id: slackChannelId,
                    name: 'general',
                    is_archived: false,
                    is_member: false,
                },
            }),
        ])
        const { app, database } = await createFixture(slack.fetcher)

        try {
            const cookie = await signUp(app, 'slack-not-member@postdot.local')
            const { projectId, channelId } = await createSlackChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(403)
            const body = (await response.json()) as { error: { code: string; message: string } }
            expect(body.error.code).toBe('insufficient_permissions')
            expect(body.error.message).toContain('/invite @bot')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps an archived channel to a client error', async () => {
        const slack = createSlackFetcher([
            verifyResponses()[0]!,
            jsonResponse({
                ok: true,
                channel: {
                    id: slackChannelId,
                    name: 'general',
                    is_archived: true,
                    is_member: true,
                },
            }),
        ])
        const { app, database } = await createFixture(slack.fetcher)

        try {
            const cookie = await signUp(app, 'slack-archived@postdot.local')
            const { projectId, channelId } = await createSlackChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ error: { code: 'invalid_channel' } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a redirecting Slack API to provider unavailable instead of invalid credentials', async () => {
        const slack = createSlackFetcher([new Response(null, { status: 302 })])
        const { app, database } = await createFixture(slack.fetcher)

        try {
            const cookie = await signUp(app, 'slack-redirect@postdot.local')
            const { projectId, channelId } = await createSlackChannel(app, cookie)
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
        const slack = createSlackFetcher([...verifyResponses(), ...verifyResponses()])
        const { app, database, publisher } = await createFixture(slack.fetcher)

        try {
            const cookie = await signUp(app, 'slack-reconnect@postdot.local')
            const { projectId, channelId } = await createSlackChannel(app, cookie)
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
                connection: { kind: 'slack', state: 'active' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('requires a human session to connect Slack', async () => {
        const { app, database } = await createFixture()

        try {
            const response = await jsonRequest(
                app,
                '/api/projects/project/channels/channel/publisher/slack/connect',
                '',
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
