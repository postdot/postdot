import { afterAll, describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { metadataForProjectAccess, postdotUserApiKeyConfigId } from '@postdot/core'
import {
    createAccessStore,
    createAssistantConnectionsStore,
    createAssistantMemoryStore,
    createAssistantPeopleStore,
    createInstallationLabsSettingsStore,
    createNotificationStore,
    createProjectBrowserAccessStore,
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
import { createAssistantSettingsService } from '../assistant/settings'
import { createPublisherRuntime } from '../publishers/runtime'
import { permissionsForCapabilities } from './api-key-permissions'
import { createBrowserSessionQueue } from './browser-queue'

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
        const auth = createAuth(database, {
            baseURL,
            secret,
            access,
            allowAdditionalSignups: 'members',
        })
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
                access: 'editors',
                queue: { live: 0, waiting: 0, maxLive: 6, maxWaiting: 16, maxWaitMs: 30_000 },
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

    test('Project browser access narrows to owners, and a full server answers the queue with its position', async () => {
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
        await labs.write([{ id: 'assistant-browser', enabled: true }])
        const sessions = createProjectBrowserSessionsStore(
            database,
            createSecretCipher({
                keyId: 'v1',
                key: new Uint8Array(32).fill(17),
                domain: 'postdot.project-browser-session',
            })
        )
        const auth = createAuth(database, {
            baseURL,
            secret,
            access,
            allowAdditionalSignups: 'members',
        })
        const cipher = createSecretCipher({
            domain: 'postdot.installation-assistant',
            keyId: 'test-v1',
            key: new Uint8Array(32).fill(7),
        })
        let clock = now
        const queue = createBrowserSessionQueue({ maxLive: 1, now: () => clock })
        const app = createApp({
            auth,
            access,
            database,
            publisher,
            browserSessions: sessions,
            browserAccessSettings: createProjectBrowserAccessStore(database, { now: () => now }),
            // One live session, so the second project has to wait in line.
            browserQueue: queue,
            assistant: {
                settings: await createAssistantSettingsService({
                    connectionsStore: createAssistantConnectionsStore(database, cipher),
                    memoryStore: createAssistantMemoryStore(database),
                }),
                people: createAssistantPeopleStore(database, cipher),
                directory: 'assistant',
                origin: baseURL,
                conversations: false,
                browser: async () => {
                    clock += 2_000
                    return {}
                },
            },
            labsSettings: labs,
            manualStore: { now: () => now },
            notifications: createNotificationStore(database, { now: () => now + 1_000 }),
        })

        try {
            const ownerCookie = await signUp(app, 'access-owner@postdot.local')
            const editorCookie = await signUp(app, 'access-editor@postdot.local')
            const viewerCookie = await signUp(app, 'access-viewer@postdot.local')

            const createProject = async (name: string) => {
                const created = await call(
                    app,
                    '/api/projects',
                    { cookie: ownerCookie },
                    post({ name })
                )
                expect(created.status).toBe(201)
                return ((await created.json()) as { project: { id: string } }).project.id
            }
            const projectId = await createProject('Blog')
            const otherProjectId = await createProject('Shop')

            const roleId = async (email: string) =>
                (await database.sql
                    .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                    .get(email))!.id
            const workspaceId = (await access.getProjectWorkspaceId(projectId))!
            for (const [email, role] of [
                ['access-editor@postdot.local', 'editor'],
                ['access-viewer@postdot.local', 'viewer'],
            ] as const) {
                const userId = await roleId(email)
                await seedWorkspaceMember(database, workspaceId, userId)
                await access.grantProjectUserAccess({ projectId, userId, role })
            }

            const status = `/api/projects/${projectId}/browser`
            const startPath = `/api/projects/${projectId}/browser/sessions`

            // Editors and owners open the browser by default; a viewer never
            // does, and a refusal hides the project like any inaccessible one.
            expect((await call(app, status, { cookie: ownerCookie })).status).toBe(200)
            expect((await call(app, status, { cookie: editorCookie })).status).toBe(200)
            expect((await call(app, status, { cookie: viewerCookie })).status).toBe(404)
            expect((await call(app, startPath, { cookie: viewerCookie }, post({}))).status).toBe(
                404
            )

            // An owner narrows it from the API, and the value reaches every route.
            const saved = await call(
                app,
                '/api/settings/labs',
                { cookie: ownerCookie },
                {
                    method: 'PUT',
                    body: JSON.stringify({ features: [], browserAccess: 'owners' }),
                }
            )
            expect(saved.status).toBe(200)
            expect(await saved.json()).toMatchObject({
                browserAccess: { access: 'owners', label: 'Owners only' },
            })
            expect((await call(app, status, { cookie: editorCookie })).status).toBe(404)
            expect((await call(app, startPath, { cookie: editorCookie }, post({}))).status).toBe(
                404
            )
            const ownerStatus = await call(app, status, { cookie: ownerCookie })
            expect(ownerStatus.status).toBe(200)
            expect(await ownerStatus.json()).toMatchObject({ access: 'owners' })

            // A start past the live limit waits in line with a position, and
            // cancelling removes the request.
            const ready = await call(app, startPath, { cookie: ownerCookie }, post({}))
            expect(ready.status).toBe(200)
            expect(await ready.json()).toMatchObject({ projectId, state: 'ready' })

            // Starting the same session again touches its slot instead of
            // queueing behind itself, even though the one slot is taken.
            const again = await call(app, startPath, { cookie: ownerCookie }, post({}))
            expect(again.status).toBe(200)
            expect(await again.json()).toMatchObject({ projectId, state: 'ready' })

            const secondPath = `/api/projects/${otherProjectId}/browser/sessions`
            const queued = await call(app, secondPath, { cookie: ownerCookie }, post({}))
            expect(queued.status).toBe(202)
            const ticket = (await queued.json()) as {
                ticket: string
                state: string
                position: number
                maxWaitMs: number
            }
            expect(ticket).toMatchObject({ state: 'queued', position: 1, maxWaitMs: 30_000 })

            // The ticket polls its own position, and only for its project.
            const polled = await call(
                app,
                `/api/projects/${otherProjectId}/browser/sessions/queue/${ticket.ticket}`,
                { cookie: ownerCookie }
            )
            expect(polled.status).toBe(200)
            expect(await polled.json()).toMatchObject({
                state: 'queued',
                position: 1,
                ticket: ticket.ticket,
            })
            const wrongProject = await call(
                app,
                `/api/projects/${projectId}/browser/sessions/queue/${ticket.ticket}`,
                { cookie: ownerCookie }
            )
            expect(wrongProject.status).toBe(404)

            const cancelled = await call(
                app,
                `/api/projects/${otherProjectId}/browser/sessions/queue/cancel`,
                { cookie: ownerCookie },
                post({ ticket: ticket.ticket })
            )
            expect(cancelled.status).toBe(200)
            expect(await cancelled.json()).toMatchObject({ state: 'cancelled', waiting: 0 })

            // The slot opens with one second left to wait. Starting the page takes two.
            expect((await call(app, secondPath, { cookie: ownerCookie }, post({}))).status).toBe(
                202
            )
            clock += 29_000
            queue.releaseProject(projectId)
            expect((await call(app, secondPath, { cookie: ownerCookie }, post({}))).status).toBe(
                200
            )
            expect((await call(app, startPath, { cookie: ownerCookie }, post({}))).status).toBe(202)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('API keys obey Project browser access, and key creation is bounded by project role', async () => {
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
        await labs.write([{ id: 'assistant-browser', enabled: true }])
        const sessions = createProjectBrowserSessionsStore(
            database,
            createSecretCipher({
                keyId: 'v1',
                key: new Uint8Array(32).fill(17),
                domain: 'postdot.project-browser-session',
            })
        )
        const auth = createAuth(database, {
            baseURL,
            secret,
            access,
            allowAdditionalSignups: 'members',
        })
        const app = createApp({
            auth,
            access,
            database,
            publisher,
            browserSessions: sessions,
            browserAccessSettings: createProjectBrowserAccessStore(database, { now: () => now }),
            browserQueue: createBrowserSessionQueue({ maxLive: 1 }),
            labsSettings: labs,
            manualStore: { now: () => now },
            notifications: createNotificationStore(database, { now: () => now + 1_000 }),
        })

        try {
            const ownerCookie = await signUp(app, 'keygate-owner@postdot.local')
            const editorCookie = await signUp(app, 'keygate-editor@postdot.local')
            const viewerCookie = await signUp(app, 'keygate-viewer@postdot.local')
            const created = await call(
                app,
                '/api/projects',
                { cookie: ownerCookie },
                post({ name: 'Blog' })
            )
            expect(created.status).toBe(201)
            const projectId = ((await created.json()) as { project: { id: string } }).project.id
            const otherCreated = await call(
                app,
                '/api/projects',
                { cookie: ownerCookie },
                post({ name: 'Shop' })
            )
            const otherProjectId = ((await otherCreated.json()) as { project: { id: string } })
                .project.id
            const roleId = async (email: string) =>
                (await database.sql
                    .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                    .get(email))!.id
            const workspaceId = (await access.getProjectWorkspaceId(projectId))!
            for (const [email, role] of [
                ['keygate-editor@postdot.local', 'editor'],
                ['keygate-viewer@postdot.local', 'viewer'],
            ] as const) {
                const userId = await roleId(email)
                await seedWorkspaceMember(database, workspaceId, userId)
                await access.grantProjectUserAccess({ projectId, userId, role })
            }

            const statusPath = `/api/projects/${projectId}/browser`
            const startPath = `/api/projects/${projectId}/browser/sessions`
            const makeKey = async (cookie: string, actionAccess: string[], name: string) =>
                call(
                    app,
                    '/api/api-keys',
                    { cookie },
                    post({ name, projectIds: [projectId], actionAccess })
                )
            // A viewer cannot be granted browser capabilities at creation.
            expect((await makeKey(viewerCookie, ['browser:write'], 'Viewer writer')).status).toBe(
                403
            )
            expect((await makeKey(viewerCookie, ['browser:read'], 'Viewer reader')).status).toBe(
                403
            )
            // An editor cannot be granted browser:manage at creation.
            expect((await makeKey(editorCookie, ['browser:manage'], 'Editor manager')).status).toBe(
                403
            )
            const editorKey = await makeKey(
                editorCookie,
                ['browser:read', 'browser:write'],
                'Editor writer'
            )
            expect(editorKey.status).toBe(201)
            const editorToken = ((await editorKey.json()) as { token: string }).token

            // Seeded directly, bypassing creation: a viewer key is refused at
            // runtime under the default Editors and owners level.
            const viewerId = await roleId('keygate-viewer@postdot.local')
            const seeded = await auth.api.createApiKey({
                body: {
                    configId: postdotUserApiKeyConfigId,
                    name: 'Seeded viewer writer',
                    userId: viewerId,
                    permissions: permissionsForCapabilities(['browser:read', 'browser:write']),
                    metadata: metadataForProjectAccess([projectId]),
                },
            })
            const viewerToken = seeded.key
            expect((await call(app, statusPath, { token: viewerToken })).status).toBe(404)
            expect((await call(app, startPath, { token: viewerToken }, post({}))).status).toBe(404)

            // The editor key works while editors are admitted.
            expect((await call(app, startPath, { token: editorToken }, post({}))).status).toBe(200)

            // Narrowing to Owners only takes the editor key out at once: the
            // capability alone no longer implies project access.
            const saved = await call(
                app,
                '/api/settings/labs',
                { cookie: ownerCookie },
                {
                    method: 'PUT',
                    body: JSON.stringify({ features: [], browserAccess: 'owners' }),
                }
            )
            expect(saved.status).toBe(200)
            expect((await call(app, statusPath, { token: editorToken })).status).toBe(404)
            expect(
                (await call(app, startPath, { token: editorToken }, post({ name: 'blog' }))).status
            ).toBe(404)
            // A seeded editor manage key cannot sign out either.
            const editorId = await roleId('keygate-editor@postdot.local')
            const seededManage = await auth.api.createApiKey({
                body: {
                    configId: postdotUserApiKeyConfigId,
                    name: 'Seeded editor manager',
                    userId: editorId,
                    permissions: permissionsForCapabilities(['browser:manage']),
                    metadata: metadataForProjectAccess([projectId]),
                },
            })
            expect(
                (
                    await call(
                        app,
                        `/api/projects/${projectId}/browser/sessions/default/clear`,
                        { token: seededManage.key },
                        post({ confirm: true })
                    )
                ).status
            ).toBe(404)

            // Queue tickets are scoped to their project and their requester,
            // and polling one needs only browser:read.
            const ownerKey = await makeKey(ownerCookie, ['browser:read'], 'Owner reader')
            expect(ownerKey.status).toBe(201)
            const ownerReadToken = ((await ownerKey.json()) as { token: string }).token
            const queued = await call(
                app,
                startPath,
                { cookie: ownerCookie },
                post({ name: 'blog' })
            )
            expect(queued.status).toBe(202)
            const ticket = ((await queued.json()) as { ticket: string }).ticket
            const polled = await call(
                app,
                `/api/projects/${projectId}/browser/sessions/queue/${ticket}`,
                { token: ownerReadToken }
            )
            expect(polled.status).toBe(200)
            const wrongProjectCancel = await call(
                app,
                `/api/projects/${otherProjectId}/browser/sessions/queue/cancel`,
                { cookie: ownerCookie },
                post({ ticket })
            )
            expect(wrongProjectCancel.status).toBe(404)
            const otherUserCancel = await call(
                app,
                `/api/projects/${projectId}/browser/sessions/queue/cancel`,
                { cookie: editorCookie },
                post({ ticket })
            )
            expect(otherUserCancel.status).toBe(404)
            const ownCancel = await call(
                app,
                `/api/projects/${projectId}/browser/sessions/queue/cancel`,
                { cookie: ownerCookie },
                post({ ticket })
            )
            expect(ownCancel.status).toBe(200)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
