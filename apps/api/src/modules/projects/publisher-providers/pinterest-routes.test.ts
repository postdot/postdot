import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { PinterestFetcher } from '@postdot/pinterest'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const accessToken = 'pinterest-access-token-value'
const boardId = '549755885166'
const secondBoardId = '9988776655'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createPinterestFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: PinterestFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Pinterest request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(pinterestFetcher?: PinterestFetcher) {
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
        ...(pinterestFetcher === undefined ? {} : { pinterestFetcher }),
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

async function createPinterestChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Pinterest project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Board', profile: 'pinterest' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('pinterest')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function accountResponse(): Response {
    return jsonResponse({ username: 'postdot', account_type: 'BUSINESS' })
}

function boardResponse(name = 'Release notes'): Response {
    return jsonResponse({ id: boardId, name })
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ accessToken, boardId, ...overrides })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/pinterest/connect`
}

describe('Pinterest publisher connection routes', () => {
    it('verifies the account and board and stores the board on the destination without exposing the token', async () => {
        const pinterest = createPinterestFetcher([accountResponse(), boardResponse()])
        const { app, database } = await createFixture(pinterest.fetcher)

        try {
            const cookie = await signUp(app, 'pinterest-operator@postdot.local')
            const { projectId, channelId } = await createPinterestChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'pinterest',
                providerId: 'pinterest',
                destination: { type: 'channel', id: boardId, name: 'Release notes' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)

            expect(String(pinterest.calls[0]?.input)).toBe(
                'https://api.pinterest.com/v5/user_account'
            )
            expect(String(pinterest.calls[1]?.input)).toBe(
                `https://api.pinterest.com/v5/boards/${boardId}`
            )
            for (const call of pinterest.calls) {
                expect(new Headers(call.init?.headers).get('authorization')).toBe(
                    `Bearer ${accessToken}`
                )
            }
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed tokens and board IDs without calling Pinterest', async () => {
        const pinterest = createPinterestFetcher([])
        const { app, database } = await createFixture(pinterest.fetcher)

        try {
            const cookie = await signUp(app, 'pinterest-invalid@postdot.local')
            const { projectId, channelId } = await createPinterestChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const badToken = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ accessToken: 'has space' }),
            })
            expect(badToken.status).toBe(400)
            expect(await badToken.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })

            const badBoard = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ boardId: 'two words' }),
            })
            expect(badBoard.status).toBe(400)
            expect(await badBoard.json()).toMatchObject({
                error: { code: 'invalid_board' },
            })
            expect(pinterest.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps a rejected token to invalid_access_token and a missing board to invalid_board', async () => {
        const rejected = createPinterestFetcher([
            jsonResponse({ code: 401, message: 'Invalid token' }, 401),
        ])
        const first = await createFixture(rejected.fetcher)
        try {
            const cookie = await signUp(first.app, 'pinterest-rejected@postdot.local')
            const { projectId, channelId } = await createPinterestChannel(first.app, cookie)
            const response = await jsonRequest(
                first.app,
                connectPath(projectId, channelId),
                cookie,
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
        } finally {
            await closeTestDatabase(first.database)
        }

        const missingBoard = createPinterestFetcher([
            accountResponse(),
            jsonResponse({ code: 404, message: 'Board not found' }, 404),
        ])
        const second = await createFixture(missingBoard.fetcher)
        try {
            const cookie = await signUp(second.app, 'pinterest-badboard@postdot.local')
            const { projectId, channelId } = await createPinterestChannel(second.app, cookie)
            const response = await jsonRequest(
                second.app,
                connectPath(projectId, channelId),
                cookie,
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_board' },
            })
        } finally {
            await closeTestDatabase(second.database)
        }
    })

    it('rejects a second active publisher with 409', async () => {
        const pinterest = createPinterestFetcher([accountResponse(), boardResponse()])
        const { app, database } = await createFixture(pinterest.fetcher)

        try {
            const cookie = await signUp(app, 'pinterest-duplicate@postdot.local')
            const { projectId, channelId } = await createPinterestChannel(app, cookie)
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

    it('keeps different boards on two channels that share one account', async () => {
        const pinterest = createPinterestFetcher([
            accountResponse(),
            boardResponse(),
            accountResponse(),
            jsonResponse({ id: secondBoardId, name: 'Blog' }),
        ])
        const { app, database } = await createFixture(pinterest.fetcher)

        try {
            const cookie = await signUp(app, 'pinterest-shared@postdot.local')
            const { projectId, channelId } = await createPinterestChannel(app, cookie)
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
                    body: JSON.stringify({ name: 'Blog board', profile: 'pinterest' }),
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
                { method: 'POST', body: connectBody({ boardId: secondBoardId }) }
            )
            expect(second.status).toBe(200)
            const secondBody = (await second.json()) as { connection: Record<string, unknown> }
            expect(secondBody.connection).toMatchObject({
                destination: { type: 'channel', id: secondBoardId, name: 'Blog' },
            })
            expect(JSON.stringify(secondBody)).not.toContain(accessToken)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
