import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { LemmyFetcher } from '@postdot/lemmy'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const instanceUrl = 'https://lemmy.world'
const accessToken = 'lemmy-jwt-token-value'
const communityName = 'technology'
const communityId = 42

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createLemmyFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: LemmyFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Lemmy request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(lemmyFetcher?: LemmyFetcher) {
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
        ...(lemmyFetcher === undefined ? {} : { lemmyFetcher }),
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

async function createLemmyChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Lemmy project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Community', profile: 'lemmy' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('lemmy')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function siteResponse(): Response {
    return jsonResponse({
        my_user: {
            local_user_view: {
                person: { id: 7, name: 'postdot_bot' },
            },
        },
        site_view: { site: { id: 1, name: 'Lemmy.world' } },
    })
}

function communityResponse(id = communityId, name = communityName): Response {
    return jsonResponse({
        community_view: { community: { id, name, title: 'Technology' } },
    })
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ instanceUrl, accessToken, communityName, ...overrides })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/lemmy/connect`
}

describe('Lemmy publisher connection routes', () => {
    it('verifies the user and community and stores the community on the destination without exposing the token', async () => {
        const lemmy = createLemmyFetcher([siteResponse(), communityResponse()])
        const { app, database } = await createFixture(lemmy.fetcher)

        try {
            const cookie = await signUp(app, 'lemmy-operator@postdot.local')
            const { projectId, channelId } = await createLemmyChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'lemmy',
                providerId: 'lemmy',
                endpointUrl: instanceUrl,
                destination: { type: 'channel', id: '42', name: 'technology' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(lemmy.calls[0]?.input)).toBe(`${instanceUrl}/api/v3/site`)
            expect(new Headers(lemmy.calls[0]?.init?.headers).get('authorization')).toBe(
                `Bearer ${accessToken}`
            )
            expect(String(lemmy.calls[1]?.input)).toBe(
                `${instanceUrl}/api/v3/community?name=technology`
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed installation URLs, tokens and community names without calling Lemmy', async () => {
        const lemmy = createLemmyFetcher([])
        const { app, database } = await createFixture(lemmy.fetcher)

        try {
            const cookie = await signUp(app, 'lemmy-invalid@postdot.local')
            const { projectId, channelId } = await createLemmyChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const badSite = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ instanceUrl: 'http://lemmy.world' }),
            })
            expect(badSite.status).toBe(400)
            expect(await badSite.json()).toMatchObject({
                error: { code: 'invalid_site_url' },
            })

            const badToken = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ accessToken: 'has space' }),
            })
            expect(badToken.status).toBe(400)
            expect(await badToken.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })

            const badCommunity = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ communityName: 'tech@lemmy.world' }),
            })
            expect(badCommunity.status).toBe(400)
            expect(await badCommunity.json()).toMatchObject({
                error: { code: 'invalid_community' },
            })
            expect(lemmy.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected token to invalid_access_token and an unknown community to invalid_community', async () => {
        const rejected = createLemmyFetcher([jsonResponse({ error: 'not_logged_in' }, 401)])
        const first = await createFixture(rejected.fetcher)
        try {
            const cookie = await signUp(first.app, 'lemmy-rejected@postdot.local')
            const { projectId, channelId } = await createLemmyChannel(first.app, cookie)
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

        const missingCommunity = createLemmyFetcher([
            siteResponse(),
            jsonResponse({ error: 'couldnt_find_community' }, 400),
        ])
        const second = await createFixture(missingCommunity.fetcher)
        try {
            const cookie = await signUp(second.app, 'lemmy-badcommunity@postdot.local')
            const { projectId, channelId } = await createLemmyChannel(second.app, cookie)
            const response = await jsonRequest(
                second.app,
                connectPath(projectId, channelId),
                cookie,
                {
                    method: 'POST',
                    body: connectBody(),
                }
            )
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_community' },
            })
        } finally {
            await closeTestDatabase(second.database)
        }
    })

    it('rejects a second active publisher with 409', async () => {
        const lemmy = createLemmyFetcher([siteResponse(), communityResponse()])
        const { app, database } = await createFixture(lemmy.fetcher)

        try {
            const cookie = await signUp(app, 'lemmy-duplicate@postdot.local')
            const { projectId, channelId } = await createLemmyChannel(app, cookie)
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

    it('keeps different communities on two channels that share one account', async () => {
        const lemmy = createLemmyFetcher([
            siteResponse(),
            communityResponse(),
            siteResponse(),
            communityResponse(43, 'announcements'),
        ])
        const { app, database } = await createFixture(lemmy.fetcher)

        try {
            const cookie = await signUp(app, 'lemmy-shared@postdot.local')
            const { projectId, channelId } = await createLemmyChannel(app, cookie)
            const first = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })
            expect(first.status).toBe(200)

            const secondChannelResponse = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({ name: 'Announcements', profile: 'lemmy' }),
                }
            )
            expect(secondChannelResponse.status).toBe(201)
            const secondChannelBody = (await secondChannelResponse.json()) as {
                channel: { id: string }
            }
            const second = await jsonRequest(
                app,
                connectPath(projectId, secondChannelBody.channel.id),
                cookie,
                {
                    method: 'POST',
                    body: connectBody({ communityName: 'announcements' }),
                }
            )
            expect(second.status).toBe(200)
            const secondBody = (await second.json()) as { connection: Record<string, unknown> }
            expect(secondBody.connection).toMatchObject({
                destination: { type: 'channel', id: '43', name: 'announcements' },
            })
            expect(JSON.stringify(secondBody)).not.toContain(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
