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
    expiresAt: number | null
    createdAt: number
}

async function mintQuickStart(app: ReturnType<typeof createApp>, cookie: string, agent: string) {
    const response = await jsonRequest(app, '/api/api-keys', cookie, {
        method: 'POST',
        body: JSON.stringify({
            name: `${agent} (quick start)`,
            projectIds: null,
            actionAccess: ['project:read', 'publication:manage'],
            expiresAt: now + 7 * 24 * 60 * 60 * 1000,
            origin: 'quick-start',
            agent,
        }),
    })
    expect(response.status).toBe(201)
    return (await response.json()) as { key: ListedKey; token: string }
}

async function listKeys(app: ReturnType<typeof createApp>, cookie: string) {
    const response = await jsonRequest(app, '/api/api-keys', cookie)
    return ((await response.json()) as { keys: ListedKey[] }).keys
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
            // The second call landed inside the one-minute write window, so the
            // stored client is still the first call's.
            expect(key).toMatchObject({
                origin: 'quick-start',
                agent: 'claude-code',
                lastUsedAt: now,
                lastClient: 'Claude Code',
                firstUsedAt: now,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('revokes an unused quick-start predecessor and extends a used key', async () => {
        const { app, database } = await createFixture()
        try {
            const cookie = await signUp(app, 'accumulate@postdot.local')
            await mintQuickStart(app, cookie, 'codex')
            const second = await mintQuickStart(app, cookie, 'codex')
            let keys = await listKeys(app, cookie)
            expect(keys.map(key => key.id)).toEqual([second.key.id])

            // The fresh key carries only the short unused expiry.
            const sevenDays = 7 * 24 * 60 * 60 * 1000
            expect(second.key.expiresAt).not.toBeNull()
            expect(
                Math.abs(second.key.expiresAt! - (second.key.createdAt + sevenDays))
            ).toBeLessThan(120_000)

            expect(
                (await bearerRequest(app, '/api/projects', second.token, 'codex/1.0')).status
            ).toBe(200)
            const third = await mintQuickStart(app, cookie, 'codex')
            keys = await listKeys(app, cookie)
            // The used predecessor stays; only the unused one was revoked.
            expect(keys.map(key => key.id).sort()).toEqual([second.key.id, third.key.id].sort())

            const used = keys.find(key => key.id === second.key.id)
            const normalLifetime = 180 * 24 * 60 * 60 * 1000
            expect(used?.expiresAt).not.toBeNull()
            // The first call extended the short expiry well past seven days,
            // toward the normal lifetime counted from creation. The plugin
            // counts from its own clock while the fixture clock is fixed, so
            // pin the extended window rather than an exact instant.
            expect(used!.expiresAt!).toBeGreaterThan(used!.createdAt + 90 * 24 * 60 * 60 * 1000)
            expect(used!.expiresAt!).toBeLessThanOrEqual(used!.createdAt + normalLifetime + 120_000)
        } finally {
            await closeTestDatabase(database)
        }
    })

    // Moving scheduled work is refused by the publication handler's own
    // dispatch check and covered in publication-move-routes.test.ts; the
    // route-level capability gate is what publish and schedule hit here.
    it('refuses publish and schedule for a drafts-only key', async () => {
        const { app, database } = await createFixture()
        try {
            const cookie = await signUp(app, 'drafts@postdot.local')
            const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
                method: 'POST',
                body: JSON.stringify({ name: 'Drafts project' }),
            })
            expect(projectResponse.status).toBe(201)
            const { project } = (await projectResponse.json()) as { project: { id: string } }
            const minted = await mintQuickStart(app, cookie, 'claude-code')
            const base = `/api/projects/${project.id}/publications`
            const attempts: Array<{ path: string; init: RequestInit }> = [
                {
                    path: `${base}/publication-1/publish`,
                    init: { method: 'POST', body: JSON.stringify({}) },
                },
                {
                    path: `${base}/schedule`,
                    init: {
                        method: 'PATCH',
                        body: JSON.stringify({
                            publicationIds: ['publication-1'],
                            scheduledAt: now + 86_400_000,
                        }),
                    },
                },
            ]
            for (const attempt of attempts) {
                const response = await app.handle(
                    new Request(`${baseURL}${attempt.path}`, {
                        method: attempt.init.method,
                        headers: {
                            authorization: `Bearer ${minted.token}`,
                            'content-type': 'application/json',
                        },
                        body: attempt.init.body as string,
                    })
                )
                expect(response.status).toBe(403)
            }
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
                body: JSON.stringify({ actionAccess: null, projectIds: null }),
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
