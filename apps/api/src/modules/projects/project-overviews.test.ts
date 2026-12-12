import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createTaxonomyStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(9)

async function createFixture() {
    const opened = await openTestDatabase()
    const database = opened.database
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
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
        taxonomy: createTaxonomyStore(database, { now: () => now }),
        allowAdditionalSignups: true,
    })
    return { app, database, opened }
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

async function createProject(app: ReturnType<typeof createApp>, cookie: string, name: string) {
    const response = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name }),
    })
    expect(response.status).toBe(201)
    const body = (await response.json()) as { project: { id: string; name: string } }
    return body.project
}

describe('project overviews and onboarding checklist API', () => {
    it('shows one summary per accessible project and scopes API keys to their projects', async () => {
        const { app, database } = await createFixture()
        try {
            const cookie = await signUp(app, 'owner@postdot.local')
            const first = await createProject(app, cookie, 'Alpha project')
            const second = await createProject(app, cookie, 'Beta project')

            const unauthenticated = await app.handle(
                new Request(`${baseURL}/api/project-overviews`)
            )
            expect(unauthenticated.status).toBe(401)

            const response = await jsonRequest(app, '/api/project-overviews', cookie)
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                projects: Array<{
                    projectId: string
                    name: string
                    failedCount: number
                    nextScheduled: unknown
                    lastPublished: unknown
                }>
            }
            expect(body.projects.map(project => project.projectId).sort()).toEqual(
                [first.id, second.id].sort()
            )
            expect(body.projects.map(project => project.name).sort()).toEqual([
                'Alpha project',
                'Beta project',
            ])
            for (const project of body.projects) {
                expect(project.failedCount).toBe(0)
                expect(project.nextScheduled).toBeNull()
                expect(project.lastPublished).toBeNull()
            }

            const keyResponse = await jsonRequest(app, '/api/api-keys', cookie, {
                method: 'POST',
                body: JSON.stringify({
                    name: 'Alpha reader',
                    projectIds: [first.id],
                    actionAccess: ['project:read'],
                }),
            })
            expect(keyResponse.status).toBe(201)
            const { token } = (await keyResponse.json()) as { token: string }
            const scoped = await app.handle(
                new Request(`${baseURL}/api/project-overviews`, {
                    headers: { authorization: `Bearer ${token}` },
                })
            )
            expect(scoped.status).toBe(200)
            const scopedBody = (await scoped.json()) as {
                projects: Array<{ projectId: string }>
            }
            expect(scopedBody.projects.map(project => project.projectId)).toEqual([first.id])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('derives checklist steps and keeps dismissal per user, session only', async () => {
        const { app, database } = await createFixture()
        try {
            const cookie = await signUp(app, 'owner@postdot.local')
            await createProject(app, cookie, 'Alpha project')

            const initial = await jsonRequest(app, '/api/onboarding-checklist', cookie)
            expect(initial.status).toBe(200)
            expect(await initial.json()).toEqual({
                steps: {
                    project: true,
                    channel: false,
                    draft: false,
                    scheduled: false,
                    agent: false,
                },
                complete: false,
                dismissed: false,
                dismissedAt: null,
            })

            // Scoped to a workspace the user is not in, no step has data yet.
            const scoped = await jsonRequest(
                app,
                '/api/onboarding-checklist?workspaceId=missing-workspace',
                cookie
            )
            expect(scoped.status).toBe(200)
            expect(((await scoped.json()) as { steps: { project: boolean } }).steps.project).toBe(
                false
            )

            const dismissed = await jsonRequest(app, '/api/onboarding-checklist', cookie, {
                method: 'PUT',
                body: JSON.stringify({ dismissed: true }),
            })
            expect(dismissed.status).toBe(200)
            const dismissedBody = (await dismissed.json()) as {
                dismissed: boolean
                dismissedAt: number | null
            }
            expect(dismissedBody.dismissed).toBe(true)
            expect(dismissedBody.dismissedAt).toBe(now)

            const restored = await jsonRequest(app, '/api/onboarding-checklist', cookie, {
                method: 'PUT',
                body: JSON.stringify({ dismissed: false }),
            })
            expect(((await restored.json()) as { dismissed: boolean }).dismissed).toBe(false)

            // A personal key is not a connected agent (onboarding-18). A
            // quick-start key counts only after the agent's first call: the
            // wizard mints it mid-connection, so minting alone leaves the
            // step undone (onboarding-06). Keys cannot read or dismiss the
            // checklist either way.
            const keyResponse = await jsonRequest(app, '/api/api-keys', cookie, {
                method: 'POST',
                body: JSON.stringify({
                    name: 'Agent key',
                    projectIds: null,
                    actionAccess: ['project:read'],
                }),
            })
            expect(keyResponse.status).toBe(201)
            const { token } = (await keyResponse.json()) as { token: string }
            const afterKey = await jsonRequest(app, '/api/onboarding-checklist', cookie)
            expect(((await afterKey.json()) as { steps: { agent: boolean } }).steps.agent).toBe(
                false
            )

            const quickStartResponse = await jsonRequest(app, '/api/api-keys', cookie, {
                method: 'POST',
                body: JSON.stringify({
                    name: 'Claude Code',
                    projectIds: null,
                    actionAccess: ['project:read'],
                    origin: 'quick-start',
                    agent: 'claude-code',
                }),
            })
            expect(quickStartResponse.status).toBe(201)
            const { token: quickStartToken } = (await quickStartResponse.json()) as {
                token: string
            }
            const afterMint = await jsonRequest(app, '/api/onboarding-checklist', cookie)
            expect(((await afterMint.json()) as { steps: { agent: boolean } }).steps.agent).toBe(
                false
            )

            const firstUse = await app.handle(
                new Request(`${baseURL}/api/projects`, {
                    headers: {
                        authorization: `Bearer ${quickStartToken}`,
                        'user-agent': 'claude-code/2.0',
                    },
                })
            )
            expect(firstUse.status).toBe(200)
            const afterFirstUse = await jsonRequest(app, '/api/onboarding-checklist', cookie)
            expect(
                ((await afterFirstUse.json()) as { steps: { agent: boolean } }).steps.agent
            ).toBe(true)

            const byKey = await app.handle(
                new Request(`${baseURL}/api/onboarding-checklist`, {
                    headers: { authorization: `Bearer ${token}` },
                })
            )
            expect(byKey.status).toBe(403)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
