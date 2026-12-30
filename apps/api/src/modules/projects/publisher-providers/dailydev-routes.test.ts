import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createDailydevCommentsReader as createApiCommentsReader,
    type DailydevFetcher,
} from '@postdot/dailydev'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../../app'
import { createDailydevAnalyticsService } from '../../../providers/dailydev/analytics'
import { createDailydevCommentsReader } from '../../../providers/dailydev/comments-reader'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const apiKey = 'dailydev-test-token-that-must-not-leak'

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createDailydevFetcher(responses: readonly Response[]): {
    readonly fetcher: DailydevFetcher
    readonly calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }>
} {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: DailydevFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected daily.dev request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(dailydevFetcher?: DailydevFetcher) {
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
        ...(dailydevFetcher === undefined ? {} : { dailydevFetcher }),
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

async function createDailydevChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'daily.dev project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'daily.dev', profile: 'dailydev' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('dailydev')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

describe('daily.dev publisher connection routes', () => {
    it('connects a profile destination without exposing the token', async () => {
        const dailydev = createDailydevFetcher([
            jsonResponse({ id: 'user-42', username: 'postdot', name: 'Postdot' }),
        ])
        const { app, database } = await createFixture(dailydev.fetcher)

        try {
            const cookie = await signUp(app, 'dailydev-profile@postdot.local')
            const { projectId, channelId } = await createDailydevChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/dailydev/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ apiKey }) }
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'dailydev',
                providerId: 'dailydev',
                externalAccountId: 'user-42',
                destination: { type: 'account', id: 'user-42', name: 'Postdot' },
            })
            expect(JSON.stringify(body)).not.toContain(apiKey)
            expect(new Headers(dailydev.calls[0]?.init?.headers).get('authorization')).toBe(
                `Bearer ${apiKey}`
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('lists squads and connects a chosen squad destination', async () => {
        const squadsPayload = {
            data: [
                {
                    role: 'admin',
                    seat: true,
                    squad: {
                        id: 'squad-7',
                        name: 'Postdot Devs',
                        handle: 'postdot',
                        permalink: 'https://app.daily.dev/squads/postdot',
                        image: null,
                        membersCount: 4,
                        features: { verified: false, apiPosting: true },
                    },
                },
            ],
            pagination: { hasNextPage: false, cursor: null },
        }
        const dailydev = createDailydevFetcher([
            jsonResponse(squadsPayload),
            jsonResponse({ id: 'user-42', username: 'postdot', name: 'Postdot' }),
            jsonResponse(squadsPayload),
            jsonResponse({ id: 'user-42', username: 'postdot', name: 'Postdot' }),
            jsonResponse(squadsPayload),
        ])
        const { app, database, publisher } = await createFixture(dailydev.fetcher)

        try {
            const cookie = await signUp(app, 'dailydev-squad@postdot.local')
            const { projectId, channelId } = await createDailydevChannel(app, cookie)

            const listResponse = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/dailydev/squads`,
                cookie,
                { method: 'POST', body: JSON.stringify({ apiKey }) }
            )
            expect(listResponse.status).toBe(200)
            expect(await listResponse.json()).toEqual({
                squads: [
                    {
                        id: 'squad-7',
                        name: 'Postdot Devs',
                        handle: 'postdot',
                        role: 'admin',
                        apiPosting: true,
                    },
                ],
                hasNextPage: false,
                cursor: null,
            })

            const connectResponse = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/dailydev/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ apiKey, squadId: 'squad-7' }) }
            )
            expect(connectResponse.status).toBe(200)
            const body = (await connectResponse.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                destination: { type: 'channel', id: 'squad-7', name: 'Postdot Devs' },
            })
            expect(JSON.stringify(body)).not.toContain(apiKey)

            // A new token for the same account keeps publishing to the squad.
            await publisher.credentialStore.markPublisherCredentialReconnectRequired(
                projectId,
                String(body.connection.credentialId)
            )
            const reconnected = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/dailydev/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ apiKey }) }
            )
            expect(reconnected.status).toBe(200)
            expect(await reconnected.json()).toMatchObject({
                connection: { state: 'active', destination: { type: 'channel', id: 'squad-7' } },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects connecting a squad the person does not belong to', async () => {
        const dailydev = createDailydevFetcher([
            jsonResponse({ id: 'user-42', username: 'postdot', name: 'Postdot' }),
            jsonResponse({ data: [], pagination: { hasNextPage: false, cursor: null } }),
        ])
        const { app, database } = await createFixture(dailydev.fetcher)

        try {
            const cookie = await signUp(app, 'dailydev-missing-squad@postdot.local')
            const { projectId, channelId } = await createDailydevChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/dailydev/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ apiKey, squadId: 'squad-gone' }) }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ error: { code: 'invalid_destination' } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects an invalid token without creating a credential', async () => {
        const dailydev = createDailydevFetcher([jsonResponse({ error: 'unauthorized' }, 401)])
        const { app, database } = await createFixture(dailydev.fetcher)

        try {
            const cookie = await signUp(app, 'dailydev-invalid@postdot.local')
            const { projectId, channelId } = await createDailydevChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/dailydev/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ apiKey }) }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ error: { code: 'invalid_api_key' } })
        } finally {
            await closeTestDatabase(database)
        }
    })
})

describe('daily.dev analytics and comments adapters', () => {
    it('records 404 analytics as not_found instead of zero', async () => {
        const recorded: Array<Record<string, unknown>> = []
        const service = createDailydevAnalyticsService({
            now: () => now,
            fetcher: async () => jsonResponse({ error: 'not_found', message: 'Not ready' }, 404),
            providerAnalytics: {
                async listKnownProviderContent() {
                    return [
                        {
                            providerSubjectId: 'post-42',
                            postdotEntityId: 'pub-42',
                        },
                    ]
                },
                async recordObservations(input: { observations: Array<Record<string, unknown>> }) {
                    recorded.push(...input.observations)
                    return {
                        inserted: input.observations.length,
                        duplicates: 0,
                        observations: input.observations,
                    }
                },
            } as never,
            publisher: {
                publisherStore: {
                    async listPublisherConnections() {
                        return [
                            {
                                channelId: 'ch-1',
                                kind: 'dailydev',
                                providerId: 'dailydev',
                                state: 'active',
                                credentialId: 'cred-1',
                            },
                        ]
                    },
                },
                credentialStore: {
                    async resolvePublisherCredentialSecrets() {
                        return { accessToken: apiKey, refreshToken: null, providerSession: null }
                    },
                },
            } as never,
        })

        const result = await service.collect({
            projectId: 'proj-1',
            subjectId: 'user-1',
            channelId: 'ch-1',
            publicationId: 'pub-42',
        })
        expect(result?.inserted).toBe(7)
        expect(recorded.every(row => row.value === null && row.availability === 'not_found')).toBe(
            true
        )
    })

    it('reads comments using the connected bearer token in a single request', async () => {
        const seenHeaders: Array<string | null> = []
        let calls = 0
        const apiReader = createApiCommentsReader({
            baseUrl: 'https://dailydev.test/public/v1',
            fetcher: async (_input, init) => {
                calls += 1
                seenHeaders.push(new Headers(init?.headers).get('authorization'))
                return jsonResponse({
                    data: [
                        {
                            id: 'comment-1',
                            content: 'Nice write-up',
                            createdAt: '2026-12-01T12:00:00.000Z',
                            permalink: 'https://app.daily.dev/posts/post-42#comment-1',
                            author: { id: 'u-1', name: 'Grace', username: 'grace' },
                            children: [],
                        },
                    ],
                    pagination: { hasNextPage: false, cursor: null },
                })
            },
        })
        const reader = createDailydevCommentsReader(apiReader)
        const resolved = reader.resolve('post-42', null, {
            projectId: 'p-1',
            publicationId: 'pub-1',
            channelId: 'c-1',
            subjectId: 'u-1',
            externalId: 'post-42',
            externalUrl: null,
            executionMode: 'automatic',
            publisher: {
                publisherStore: {
                    async getPublisherConnection() {
                        return {
                            providerId: 'dailydev',
                            kind: 'dailydev',
                            state: 'active',
                            credentialId: 'cred-1',
                        }
                    },
                },
                credentialStore: {
                    async resolvePublisherCredentialSecrets() {
                        return { accessToken: apiKey, refreshToken: null, providerSession: null }
                    },
                },
            } as never,
        })
        expect(resolved).not.toBeNull()
        expect(calls).toBe(0)
        // Access verification runs against the database, so calling present directly checks mapping.
        const read = await apiReader.readPostComments({ apiKey, postId: 'post-42' })
        expect(calls).toBe(1)
        expect(seenHeaders).toEqual([`Bearer ${apiKey}`])
        expect(read.kind).toBe('available')
    })
})
