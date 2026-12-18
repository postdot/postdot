import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { DiscourseFetcher } from '@postdot/discourse'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const siteUrl = 'https://meta.discourse.org'
const apiUsername = 'postdot-bot'
const apiKey = 'discourse-api-key-value'
const categoryId = 42

function jsonResponse(value: unknown, status = 200): Response {
    return Response.json(value, { status })
}

function createDiscourseFetcher(responses: readonly Response[]) {
    const calls: Array<{ readonly input: string | URL | Request; readonly init?: RequestInit }> = []
    let index = 0
    const fetcher: DiscourseFetcher = async (input, init) => {
        calls.push({ input, init })
        const response = responses[index]
        index += 1
        if (response === undefined) throw new Error('Unexpected Discourse request')
        return response
    }
    return { fetcher, calls }
}

async function createFixture(discourseFetcher?: DiscourseFetcher) {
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
        ...(discourseFetcher === undefined ? {} : { discourseFetcher }),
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

async function createDiscourseChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Discourse project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Forum', profile: 'discourse' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('discourse')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function sessionResponse(): Response {
    return jsonResponse({ scopes: [] })
}

function connectBody(overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ siteUrl, apiUsername, apiKey, categoryId, ...overrides })
}

function connectPath(projectId: string, channelId: string) {
    return `/api/projects/${projectId}/channels/${channelId}/publisher/discourse/connect`
}

describe('Discourse publisher connection routes', () => {
    it('verifies the session and category and stores project-owned credentials without exposing them', async () => {
        const discourse = createDiscourseFetcher([
            sessionResponse(),
            jsonResponse({ category: { id: categoryId, name: 'Announcements' } }),
        ])
        const { app, database } = await createFixture(discourse.fetcher)

        try {
            const cookie = await signUp(app, 'discourse-operator@postdot.local')
            const { projectId, channelId } = await createDiscourseChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: connectBody(),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'discourse',
                providerId: 'discourse',
                endpointUrl: siteUrl,
                destination: { type: 'channel', id: '42', name: 'Announcements' },
            })
            expect(JSON.stringify(body)).not.toContain(apiKey)

            expect(String(discourse.calls[0]?.input)).toBe(`${siteUrl}/session/scopes.json`)
            expect(new Headers(discourse.calls[0]?.init?.headers).get('api-key')).toBe(apiKey)
            expect(new Headers(discourse.calls[0]?.init?.headers).get('api-username')).toBe(
                apiUsername
            )
            expect(String(discourse.calls[1]?.input)).toBe(`${siteUrl}/c/${categoryId}/show.json`)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('connects without a category and names the account by username', async () => {
        const discourse = createDiscourseFetcher([sessionResponse()])
        const { app, database } = await createFixture(discourse.fetcher)

        try {
            const cookie = await signUp(app, 'discourse-nocat@postdot.local')
            const { projectId, channelId } = await createDiscourseChannel(app, cookie)
            const response = await jsonRequest(app, connectPath(projectId, channelId), cookie, {
                method: 'POST',
                body: JSON.stringify({ siteUrl, apiUsername, apiKey }),
            })

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                endpointUrl: siteUrl,
                destination: { type: 'account', id: apiUsername, name: apiUsername },
            })
            expect(JSON.stringify(body)).not.toContain(apiKey)
            expect(discourse.calls).toHaveLength(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects malformed site URLs, usernames, keys and category IDs without calling Discourse', async () => {
        const discourse = createDiscourseFetcher([])
        const { app, database } = await createFixture(discourse.fetcher)

        try {
            const cookie = await signUp(app, 'discourse-invalid@postdot.local')
            const { projectId, channelId } = await createDiscourseChannel(app, cookie)
            const path = connectPath(projectId, channelId)

            const badSite = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ siteUrl: 'http://meta.discourse.org' }),
            })
            expect(badSite.status).toBe(400)
            expect(await badSite.json()).toMatchObject({
                error: { code: 'invalid_site_url' },
            })

            const badUsername = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ apiUsername: 'two words' }),
            })
            expect(badUsername.status).toBe(400)
            expect(await badUsername.json()).toMatchObject({
                error: { code: 'invalid_api_username' },
            })

            const badKey = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ apiKey: 'has space' }),
            })
            expect(badKey.status).toBe(400)
            expect(await badKey.json()).toMatchObject({
                error: { code: 'invalid_api_key' },
            })

            const badCategory = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody({ categoryId: 0 }),
            })
            // The request schema rejects non-positive category IDs before the handler runs.
            expect(badCategory.status).toBe(422)
            expect(discourse.calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('maps rejected credentials to invalid_api_key and a missing category to invalid_category', async () => {
        const rejected = createDiscourseFetcher([
            jsonResponse({ error_type: 'invalid_access', errors: ['no'] }, 403),
        ])
        const first = await createFixture(rejected.fetcher)
        try {
            const cookie = await signUp(first.app, 'discourse-rejected@postdot.local')
            const { projectId, channelId } = await createDiscourseChannel(first.app, cookie)
            const response = await jsonRequest(
                first.app,
                connectPath(projectId, channelId),
                cookie,
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_api_key' },
            })
        } finally {
            await closeTestDatabase(first.database)
        }

        const missingCategory = createDiscourseFetcher([
            sessionResponse(),
            jsonResponse({ errors: ['Not Found'] }, 404),
        ])
        const second = await createFixture(missingCategory.fetcher)
        try {
            const cookie = await signUp(second.app, 'discourse-badcat@postdot.local')
            const { projectId, channelId } = await createDiscourseChannel(second.app, cookie)
            const response = await jsonRequest(
                second.app,
                connectPath(projectId, channelId),
                cookie,
                { method: 'POST', body: connectBody() }
            )
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_category' },
            })
        } finally {
            await closeTestDatabase(second.database)
        }
    })

    it('rejects a second active publisher with 409', async () => {
        const discourse = createDiscourseFetcher([sessionResponse()])
        const { app, database } = await createFixture(discourse.fetcher)

        try {
            const cookie = await signUp(app, 'discourse-duplicate@postdot.local')
            const { projectId, channelId } = await createDiscourseChannel(app, cookie)
            const path = connectPath(projectId, channelId)
            const body = JSON.stringify({ siteUrl, apiUsername, apiKey })

            const first = await jsonRequest(app, path, cookie, { method: 'POST', body })
            expect(first.status).toBe(200)

            const second = await jsonRequest(app, path, cookie, { method: 'POST', body })
            expect(second.status).toBe(409)
            expect(await second.json()).toMatchObject({
                error: { code: 'publisher_exists' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps different categories on two channels that share one bot account', async () => {
        const discourse = createDiscourseFetcher([
            sessionResponse(),
            jsonResponse({ category: { id: categoryId, name: 'Announcements' } }),
            sessionResponse(),
            jsonResponse({ category: { id: 43, name: 'Releases' } }),
        ])
        const { app, database } = await createFixture(discourse.fetcher)

        try {
            const cookie = await signUp(app, 'discourse-shared@postdot.local')
            const { projectId, channelId } = await createDiscourseChannel(app, cookie)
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
                    body: JSON.stringify({ name: 'Releases forum', profile: 'discourse' }),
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
                { method: 'POST', body: connectBody({ categoryId: 43 }) }
            )
            expect(second.status).toBe(200)
            const secondBody = (await second.json()) as { connection: Record<string, unknown> }
            expect(secondBody.connection).toMatchObject({
                destination: { type: 'channel', id: '43', name: 'Releases' },
            })
            expect(JSON.stringify(secondBody)).not.toContain(apiKey)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
