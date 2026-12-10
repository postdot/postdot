import { afterAll, describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createInstallationLabsSettingsStore,
    createNotificationStore,
    createProjectBrowserSessionsStore,
    createSecretCipher,
} from '@postdot/db'
import {
    closeTestDatabase,
    openTestDatabase,
    seedWorkspaceMember,
    type TestDatabase,
} from '@postdot/db/testing'

import { createApp } from '../../app'
import { createBrowserArchivePurger } from '../assistant/browser-purge'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000

const sidecarCalls: Record<string, unknown>[] = []
const sidecar = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
        sidecarCalls.push((await request.json()) as Record<string, unknown>)
        return Response.json({ deleted: true })
    },
})
afterAll(() => sidecar.stop(true))

type App = ReturnType<typeof createApp>

async function signUp(app: App, email: string) {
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
    expect(response.status).toBe(200)
    return response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
}

async function call(
    app: App,
    path: string,
    credential: { cookie?: string; token?: string },
    init: RequestInit = {}
) {
    const headers = new Headers(init.headers)
    if (credential.cookie) headers.set('cookie', credential.cookie)
    if (credential.token) headers.set('authorization', `Bearer ${credential.token}`)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })

describe('project browser routes', () => {
    test('status and sign-out follow Labs, role, capability, and confirmation rules', async () => {
        const testDatabase: TestDatabase = await openTestDatabase()
        const { database } = testDatabase
        const publisher = createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey: new Uint8Array(32).fill(7),
            publisherEncryptionKeyId: 'test-v1',
        })
        const access = createAccessStore(database, { now: () => now })
        const labs = createInstallationLabsSettingsStore(database, { now: () => now })
        const sessions = createProjectBrowserSessionsStore(
            database,
            createSecretCipher({
                keyId: 'v1',
                key: new Uint8Array(32).fill(17),
                domain: 'postdot.project-browser-session',
            })
        )
        const purger = createBrowserArchivePurger({
            sessions,
            origin: sidecar.url.origin,
            token: 'browser-test-token-with-at-least-32-chars',
        })
        const auth = createAuth(database, { baseURL, secret, access, allowAdditionalSignups: true })
        const app = createApp({
            auth,
            access,
            database,
            publisher,
            labsSettings: labs,
            browserSessions: sessions,
            browserPurger: purger,
            manualStore: { now: () => now },
            notifications: createNotificationStore(database, { now: () => now + 1_000 }),
        })

        try {
            const ownerCookie = await signUp(app, 'browser-owner@postdot.local')
            const editorCookie = await signUp(app, 'browser-editor@postdot.local')
            const created = await call(
                app,
                '/api/projects',
                { cookie: ownerCookie },
                post({
                    name: 'Blog',
                })
            )
            expect(created.status).toBe(201)
            const projectId = ((await created.json()) as { project: { id: string } }).project.id
            const editorId = (await database.sql
                .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                .get('browser-editor@postdot.local'))!.id
            const workspaceId = (await access.getProjectWorkspaceId(projectId))!
            await seedWorkspaceMember(database, workspaceId, editorId)
            await access.grantProjectUserAccess({
                projectId,
                userId: editorId,
                role: 'editor',
            })

            const statusPath = `/api/projects/${projectId}/browser`
            const clearPath = (name: string) =>
                `/api/projects/${projectId}/browser/sessions/${name}/clear`

            // Labs off by default: status and sign-out answer the standard 403.
            const off = await call(app, statusPath, { cookie: ownerCookie })
            expect(off.status).toBe(403)
            expect(await off.json()).toMatchObject({
                error: { code: 'labs_feature_disabled', featureId: 'assistant-browser' },
            })
            await labs.write([{ id: 'assistant-browser', enabled: true }])

            const { session } = await sessions.ensure(projectId, 'default')
            const status = await call(app, statusPath, { cookie: ownerCookie })
            expect(status.status).toBe(200)
            expect(await status.json()).toEqual({
                projectId,
                sessions: [
                    {
                        name: 'default',
                        createdAt: session.createdAt,
                        updatedAt: session.updatedAt,
                    },
                ],
            })

            // Destructive confirmation is required in the body.
            const unconfirmed = await call(
                app,
                clearPath('default'),
                { cookie: ownerCookie },
                post({})
            )
            expect(unconfirmed.status).toBe(400)
            expect(await unconfirmed.json()).toMatchObject({
                error: { code: 'confirmation_required' },
            })
            expect(await sessions.read(projectId, 'default')).not.toBeNull()

            // Editors may read state but signing out destroys a shared
            // credential, so it stays owner-only and hides the project.
            const editorStatus = await call(app, statusPath, { cookie: editorCookie })
            expect(editorStatus.status).toBe(200)
            const editorClear = await call(
                app,
                clearPath('default'),
                { cookie: editorCookie },
                post({ confirm: true })
            )
            expect(editorClear.status).toBe(404)

            // The owner signs out: the row goes, the sidecar archive is
            // purged through the queue, and both audit events are written.
            const cleared = await call(
                app,
                clearPath('default'),
                { cookie: ownerCookie },
                post({ confirm: true })
            )
            expect(cleared.status).toBe(200)
            expect(await cleared.json()).toEqual({
                projectId,
                name: 'default',
                signedOut: true,
                wasSignedIn: true,
            })
            expect(await sessions.read(projectId, 'default')).toBeNull()
            expect(await sessions.pendingPurges()).toEqual([])
            expect(sidecarCalls.at(-1)).toMatchObject({
                action: 'delete',
                id: session.archiveId,
            })
            const actions = (
                await database.sql
                    .statement<{ readonly action: string }, [string]>(
                        'select action from audit_events where project_id = ?1'
                    )
                    .all(projectId)
            ).map(row => row.action)
            expect(actions).toContain('browser.session.cleared')
            expect(actions).toContain('browser.archive.purged')

            // Signing out again is idempotent.
            const again = await call(
                app,
                clearPath('default'),
                { cookie: ownerCookie },
                post({ confirm: true })
            )
            expect(again.status).toBe(200)
            expect(await again.json()).toMatchObject({ wasSignedIn: false })

            // API keys: browser:read reads status, browser:manage signs out,
            // and a key without the capability is refused before the handler.
            const makeKey = async (actionAccess: string[], name: string) => {
                const response = await call(
                    app,
                    '/api/api-keys',
                    { cookie: ownerCookie },
                    post({ name, projectIds: [projectId], actionAccess })
                )
                expect(response.status).toBe(201)
                return ((await response.json()) as { token: string }).token
            }
            const readToken = await makeKey(['browser:read'], 'Browser reader')
            const manageToken = await makeKey(['browser:manage'], 'Browser manager')

            const keyStatus = await call(app, statusPath, { token: readToken })
            expect(keyStatus.status).toBe(200)
            const keyDenied = await call(
                app,
                clearPath('default'),
                { token: readToken },
                post({
                    confirm: true,
                })
            )
            expect(keyDenied.status).toBe(403)

            await sessions.ensure(projectId, 'default')
            const keyCleared = await call(
                app,
                clearPath('default'),
                { token: manageToken },
                post({ confirm: true })
            )
            expect(keyCleared.status).toBe(200)
            expect(await keyCleared.json()).toMatchObject({ wasSignedIn: true })
            expect(await sessions.read(projectId, 'default')).toBeNull()
        } finally {
            await closeTestDatabase(database)
        }
    })
})
