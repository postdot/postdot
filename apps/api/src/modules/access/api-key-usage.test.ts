import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createTaxonomyStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import type { ApiKeyFirstUse } from './user-api-key-authentication'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(9)

async function createFixture() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
        isOpenSignupAllowed: () => true,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey,
        publisherEncryptionKeyId: 'test-v1',
        bluesky: {
            clientMetadataUrl: 'https://postdot.example.test/oauth/bluesky/client-metadata.json',
            handleResolver: 'https://bsky.social',
        },
    })
    const firstUses: ApiKeyFirstUse[] = []
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
        taxonomy: createTaxonomyStore(database, { now: () => now }),
        allowAdditionalSignups: true,
        onApiKeyFirstUse: use => firstUses.push(use),
    })
    return { app, database, firstUses }
}

async function signUp(app: ReturnType<typeof createApp>, email: string) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name: email.split('@')[0],
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    expect(response.status).toBe(200)
    return response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
}

async function jsonRequest(
    app: ReturnType<typeof createApp>,
    path: string,
    cookie: string,
    init: RequestInit = {}
) {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
}

async function bearerRequest(
    app: ReturnType<typeof createApp>,
    path: string,
    token: string,
    userAgent: string
) {
    return app.handle(
        new Request(`${baseURL}${path}`, {
            headers: { authorization: `Bearer ${token}`, 'user-agent': userAgent },
        })
    )
}

interface ListedKey {
    id: string
    origin: string
    agent: string | null
    lastUsedAt: number | null
    lastClient: string | null
    firstUsedAt: number | null
}

describe('API key use and agent onboarding dismissal', () => {
    it('records first and last use with the calling client', async () => {
        const { app, database, firstUses } = await createFixture()
        try {
            const cookie = await signUp(app, 'owner@postdot.local')
            const createdResponse = await jsonRequest(app, '/api/api-keys', cookie, {
                method: 'POST',
                body: JSON.stringify({
                    name: 'Claude Code (quick start)',
                    projectIds: null,
                    actionAccess: ['project:read', 'publication:manage'],
                    origin: 'quick-start',
                    agent: 'claude-code',
                }),
            })
            expect(createdResponse.status).toBe(201)
            const created = (await createdResponse.json()) as {
                key: ListedKey
                token: string
            }
            expect(created.key.origin).toBe('quick-start')
            expect(created.key.agent).toBe('claude-code')
            expect(created.key.lastUsedAt).toBeNull()
            expect(created.key.firstUsedAt).toBeNull()

            expect(
                (await bearerRequest(app, '/api/projects', created.token, 'claude-code/2.0')).status
            ).toBe(200)
            expect(firstUses).toEqual([
                expect.objectContaining({
                    keyId: created.key.id,
                    clientName: 'Claude Code',
                    firstUsedAt: now,
                }),
            ])

            expect(
                (await bearerRequest(app, '/api/projects', created.token, '@postdot/cli/0.3.0'))
                    .status
            ).toBe(200)
            expect(firstUses).toHaveLength(1)

            const listed = (await (await jsonRequest(app, '/api/api-keys', cookie)).json()) as {
                keys: ListedKey[]
            }
            const key = listed.keys.find(candidate => candidate.id === created.key.id)
            expect(key).toMatchObject({
                origin: 'quick-start',
                agent: 'claude-code',
                lastUsedAt: now,
                lastClient: 'Postdot CLI',
                firstUsedAt: now,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps the pill dismissal per user and refuses API keys', async () => {
        const { app, database } = await createFixture()
        try {
            const cookie = await signUp(app, 'first@postdot.local')
            const otherCookie = await signUp(app, 'second@postdot.local')

            const initial = (await (
                await jsonRequest(app, '/api/agent-onboarding', cookie)
            ).json()) as { dismissed: boolean; dismissedAt: number | null }
            expect(initial).toEqual({ dismissed: false, dismissedAt: null })

            const dismissed = (await (
                await jsonRequest(app, '/api/agent-onboarding', cookie, {
                    method: 'PUT',
                    body: JSON.stringify({ dismissed: true }),
                })
            ).json()) as { dismissed: boolean; dismissedAt: number | null }
            expect(dismissed).toEqual({ dismissed: true, dismissedAt: now })

            const other = (await (
                await jsonRequest(app, '/api/agent-onboarding', otherCookie)
            ).json()) as { dismissed: boolean }
            expect(other.dismissed).toBe(false)

            const restored = (await (
                await jsonRequest(app, '/api/agent-onboarding', cookie, {
                    method: 'PUT',
                    body: JSON.stringify({ dismissed: false }),
                })
            ).json()) as { dismissed: boolean; dismissedAt: number | null }
            expect(restored).toEqual({ dismissed: false, dismissedAt: null })

            const createdResponse = await jsonRequest(app, '/api/api-keys', cookie, {
                method: 'POST',
                body: JSON.stringify({ projectIds: null }),
            })
            const { token } = (await createdResponse.json()) as { token: string }
            const keyAttempt = await app.handle(
                new Request(`${baseURL}/api/agent-onboarding`, {
                    headers: { authorization: `Bearer ${token}` },
                })
            )
            expect(keyAttempt.status).toBe(403)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
