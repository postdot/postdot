import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { TikTokFetcher } from '@postdot/tiktok'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const accessToken = 'tiktok-test-access-token-that-must-not-leak'

function createTikTokFetcher(options: { readonly validToken?: boolean } = {}): {
    fetcher: TikTokFetcher
    calls: string[]
} {
    const calls: string[] = []
    const fetcher: TikTokFetcher = async (input, _init) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        calls.push(url.pathname)
        if (url.pathname === '/v2/user/info/') {
            if (options.validToken === false) {
                return Response.json(
                    { data: {}, error: { code: 'access_token_invalid', message: 'invalid' } },
                    { status: 401 }
                )
            }
            return Response.json({
                data: {
                    open_id: 'open-id-1',
                    display_name: 'Postdot Team',
                    username: 'postdot',
                },
                error: { code: 'ok', message: '' },
            })
        }
        if (url.pathname === '/v2/post/publish/creator_info/query/') {
            return Response.json({
                data: {
                    max_video_post_duration_sec: 600,
                    privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'],
                    comment_disabled: false,
                    duet_disabled: false,
                    stitch_disabled: false,
                },
                error: { code: 'ok', message: '' },
            })
        }
        return Response.json({ error: { code: 'not_found', message: 'missing' } }, { status: 404 })
    }
    return { fetcher, calls }
}

async function createFixture(tiktokFetcher?: TikTokFetcher) {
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
        ...(tiktokFetcher === undefined ? {} : { tiktokFetcher }),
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

async function createTikTokChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'TikTok project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Videos', profile: 'tiktok' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('tiktok')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

describe('TikTok publisher connection routes', () => {
    it('verifies and stores a creator access token without exposing it', async () => {
        const tiktok = createTikTokFetcher()
        const { app, database } = await createFixture(tiktok.fetcher)

        try {
            const cookie = await signUp(app, 'tiktok-operator@postdot.local')
            const { projectId, channelId } = await createTikTokChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/tiktok/connect`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        accessToken,
                        refreshToken: 'tiktok-test-refresh-token',
                        clientKey: 'test-client-key',
                        clientSecret: 'test-client-secret',
                    }),
                }
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: 'tiktok',
                providerId: 'tiktok',
                externalAccountId: 'open-id-1',
                destination: { type: 'account', id: 'open-id-1', name: 'Postdot Team' },
            })
            expect(JSON.stringify(body)).not.toContain(accessToken)
            expect(tiktok.calls).toContain('/v2/user/info/')
            expect(tiktok.calls).toContain('/v2/post/publish/creator_info/query/')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects an invalid access token without creating a connection', async () => {
        const tiktok = createTikTokFetcher({ validToken: false })
        const { app, database } = await createFixture(tiktok.fetcher)

        try {
            const cookie = await signUp(app, 'tiktok-invalid@postdot.local')
            const { projectId, channelId } = await createTikTokChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/tiktok/connect`,
                cookie,
                { method: 'POST', body: JSON.stringify({ accessToken }) }
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                error: { code: 'invalid_access_token' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
