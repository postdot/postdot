import { describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAssistantConversationStore,
    createBrowserTabStore,
    createInstallationLabsSettingsStore,
    createNotificationStore,
    type BrowserTabRecord,
} from '@postdot/db'
import {
    closeTestDatabase,
    openTestDatabase,
    seedWorkspaceMember,
    type TestDatabase,
} from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000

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

describe('browser tab routes', () => {
    test('project and conversation strips follow Labs, roles, capabilities, and project binding', async () => {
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
        const tabs = createBrowserTabStore(database, () => now)
        const materialized: {
            projectId: string
            sessionName: string
            tab: BrowserTabRecord
            actorUserId: string
        }[] = []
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
            browserTabs: tabs,
            browserTabActivated: (projectId, sessionName, tab, actorUserId) => {
                materialized.push({ projectId, sessionName, tab, actorUserId })
                if (tab.url.startsWith('https://fail.example')) {
                    throw new Error('BROWSER_TAKEN: A person is driving this browser')
                }
            },
            manualStore: { now: () => now },
            notifications: createNotificationStore(database, { now: () => now + 1_000 }),
        })

        try {
            const ownerCookie = await signUp(app, 'tabs-owner@postdot.local')
            const editorCookie = await signUp(app, 'tabs-editor@postdot.local')
            const viewerCookie = await signUp(app, 'tabs-viewer@postdot.local')
            const strangerCookie = await signUp(app, 'tabs-stranger@postdot.local')
            const created = await call(
                app,
                '/api/projects',
                { cookie: ownerCookie },
                post({ name: 'Blog' })
            )
            expect(created.status).toBe(201)
            const projectId = ((await created.json()) as { project: { id: string } }).project.id
            const userIdOf = async (email: string) =>
                (await database.sql
                    .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                    .get(email))!.id
            const ownerId = await userIdOf('tabs-owner@postdot.local')
            const workspaceId = (await access.getProjectWorkspaceId(projectId))!
            const editorId = await userIdOf('tabs-editor@postdot.local')
            const viewerId = await userIdOf('tabs-viewer@postdot.local')
            await seedWorkspaceMember(database, workspaceId, editorId)
            await seedWorkspaceMember(database, workspaceId, viewerId)
            await access.grantProjectUserAccess({ projectId, userId: editorId, role: 'editor' })
            await access.grantProjectUserAccess({ projectId, userId: viewerId, role: 'viewer' })

            const projectTabs = `/api/projects/${projectId}/browser/tabs`

            // Labs off by default.
            const off = await call(app, projectTabs, { cookie: ownerCookie })
            expect(off.status).toBe(403)
            expect(await off.json()).toMatchObject({
                error: { code: 'labs_feature_disabled', featureId: 'assistant-browser' },
            })
            await labs.write([{ id: 'assistant-browser', enabled: true }])

            // An untouched project strip is empty, and listing creates no page.
            const empty = await call(app, projectTabs, { cookie: editorCookie })
            expect(empty.status).toBe(200)
            expect(await empty.json()).toEqual({
                projectId,
                sessionName: 'default',
                activeOrdinal: null,
                tabs: [],
            })
            expect(materialized).toEqual([])

            const first = await call(
                app,
                projectTabs,
                { cookie: editorCookie },
                post({ url: 'https://blog.example/draft', title: 'Draft' })
            )
            expect(first.status).toBe(201)
            const firstBody = (await first.json()) as {
                tab: BrowserTabRecord
                activeOrdinal: number
            }
            expect(firstBody.tab).toMatchObject({ url: 'https://blog.example/draft' })
            expect(firstBody.activeOrdinal).toBe(firstBody.tab.ordinal)
            expect(materialized).toEqual([
                expect.objectContaining({
                    projectId,
                    tab: expect.objectContaining({ url: 'https://blog.example/draft' }),
                }),
            ])

            const second = await call(
                app,
                projectTabs,
                { cookie: ownerCookie },
                post({ url: 'https://mail.example/inbox' })
            )
            expect(second.status).toBe(201)

            // Viewers and strangers get the hidden not-found, like the project.
            expect((await call(app, projectTabs, { cookie: viewerCookie })).status).toBe(404)
            expect((await call(app, projectTabs, { cookie: strangerCookie })).status).toBe(404)

            const listed = await call(app, projectTabs, { cookie: editorCookie })
            expect(listed.status).toBe(200)
            const listedBody = (await listed.json()) as {
                activeOrdinal: number
                tabs: BrowserTabRecord[]
            }
            expect(listedBody.tabs).toHaveLength(2)

            // Activation moves the active record and materializes that tab only.
            materialized.length = 0
            const activated = await call(
                app,
                `${projectTabs}/${firstBody.tab.ordinal}/activate`,
                { cookie: editorCookie },
                post({})
            )
            expect(activated.status).toBe(200)
            expect(await activated.json()).toMatchObject({
                activeOrdinal: firstBody.tab.ordinal,
            })
            expect(materialized.map(entry => entry.tab.url)).toEqual(['https://blog.example/draft'])
            expect(materialized[0]).toMatchObject({ sessionName: 'default', actorUserId: editorId })

            // Closing the active tab activates the most recent remaining tab.
            const closed = await call(
                app,
                `${projectTabs}/${firstBody.tab.ordinal}`,
                { cookie: editorCookie },
                { method: 'DELETE' }
            )
            expect(closed.status).toBe(200)
            const closedBody = (await closed.json()) as { activeOrdinal: number; tabs: unknown[] }
            expect(closedBody.tabs).toHaveLength(1)
            expect(closedBody.activeOrdinal).not.toBe(firstBody.tab.ordinal)

            const missing = await call(
                app,
                `${projectTabs}/99/activate`,
                { cookie: editorCookie },
                post({})
            )
            expect(missing.status).toBe(404)
            expect(await missing.json()).toMatchObject({ error: { code: 'tab_not_found' } })

            const invalid = await call(
                app,
                projectTabs,
                { cookie: editorCookie },
                post({ url: 'ftp://files.example/x' })
            )
            expect(invalid.status).toBe(400)
            expect(await invalid.json()).toMatchObject({ error: { code: 'invalid_url' } })

            // API keys: browser:read lists, browser:write opens, neither crosses projects.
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
            const readToken = await makeKey(['browser:read'], 'Tab reader')
            const writeToken = await makeKey(['browser:write'], 'Tab writer')
            expect((await call(app, projectTabs, { token: readToken })).status).toBe(200)
            expect(
                (
                    await call(
                        app,
                        projectTabs,
                        { token: readToken },
                        post({ url: 'https://x.example/' })
                    )
                ).status
            ).toBe(403)
            const keyOpened = await call(
                app,
                projectTabs,
                { token: writeToken },
                post({ url: 'https://key.example/' })
            )
            expect(keyOpened.status).toBe(201)

            // A materialization failure is a real error state in the response:
            // the tab record exists, but the live page did not move.
            const failed = await call(
                app,
                projectTabs,
                { cookie: editorCookie },
                post({ url: 'https://fail.example/blocked' })
            )
            expect(failed.status).toBe(201)
            const failedBody = (await failed.json()) as {
                materialization: string
                materializeError?: string
                tabs: BrowserTabRecord[]
            }
            expect(failedBody.materialization).toBe('failed')
            expect(failedBody.materializeError).toContain('BROWSER_TAKEN')
            expect(failedBody.tabs.map(tab => tab.url)).toContain('https://fail.example/blocked')

            // A key with only browser:read cannot mutate the project strip:
            // open, activate and close all refuse.
            const readOnlyOrdinal = failedBody.tabs[0]!.ordinal
            expect(
                (
                    await call(
                        app,
                        projectTabs,
                        { token: readToken },
                        post({ url: 'https://read-only.example/' })
                    )
                ).status
            ).toBe(403)
            expect(
                (
                    await call(
                        app,
                        `${projectTabs}/${readOnlyOrdinal}/activate`,
                        { token: readToken },
                        post({})
                    )
                ).status
            ).toBe(403)
            expect(
                (
                    await call(
                        app,
                        `${projectTabs}/${readOnlyOrdinal}`,
                        { token: readToken },
                        { method: 'DELETE' }
                    )
                ).status
            ).toBe(403)

            // Conversation strips belong to their owner and bind to one project.
            const conversations = createAssistantConversationStore(database)
            await conversations.create(ownerId, 'tabs-conversation', 'model-1', now)
            const secondProject = await call(
                app,
                '/api/projects',
                { cookie: ownerCookie },
                post({ name: 'Other blog' })
            )
            expect(secondProject.status).toBe(201)
            const otherProjectId = ((await secondProject.json()) as { project: { id: string } })
                .project.id
            const conversationTabs = '/api/assistant/conversations/tabs-conversation/browser/tabs'

            const bound = await call(
                app,
                conversationTabs,
                { cookie: ownerCookie },
                post({ projectId, url: 'https://blog.example/draft' })
            )
            expect(bound.status).toBe(201)
            const boundBody = (await bound.json()) as {
                conversationId: string
                projectId: string
                tab: BrowserTabRecord
            }
            expect(boundBody).toMatchObject({ conversationId: 'tabs-conversation', projectId })
            const boundTab = boundBody.tab

            // Another project member cannot read someone else's conversation strip.
            expect((await call(app, conversationTabs, { cookie: editorCookie })).status).toBe(404)
            // Keys follow the spec capabilities: browser:write alone cannot
            // list, browser:read can, scoped to the bound project.
            expect((await call(app, conversationTabs, { token: writeToken })).status).toBe(403)
            expect((await call(app, conversationTabs, { token: readToken })).status).toBe(200)
            const refused = await call(app, conversationTabs, { token: writeToken })
            expect(await refused.json()).toMatchObject({
                error: { code: 'insufficient_api_key_permissions' },
            })
            // A key with only browser:read cannot mutate the conversation
            // strip either: open, activate and close all refuse.
            expect(
                (
                    await call(
                        app,
                        conversationTabs,
                        { token: readToken },
                        post({ projectId, url: 'https://read-only.example/' })
                    )
                ).status
            ).toBe(403)
            expect(
                (
                    await call(
                        app,
                        `${conversationTabs}/${boundTab.ordinal}/activate`,
                        { token: readToken },
                        post({})
                    )
                ).status
            ).toBe(403)
            expect(
                (
                    await call(
                        app,
                        `${conversationTabs}/${boundTab.ordinal}`,
                        { token: readToken },
                        { method: 'DELETE' }
                    )
                ).status
            ).toBe(403)

            const rebound = await call(
                app,
                conversationTabs,
                { cookie: ownerCookie },
                post({ projectId: otherProjectId, url: 'https://other.example/' })
            )
            expect(rebound.status).toBe(409)
            expect(await rebound.json()).toMatchObject({
                error: { code: 'browser_tab_project_mismatch' },
            })

            const conversationList = await call(app, conversationTabs, { cookie: ownerCookie })
            expect(conversationList.status).toBe(200)
            expect(await conversationList.json()).toMatchObject({
                conversationId: 'tabs-conversation',
                projectId,
                activeOrdinal: boundTab.ordinal,
            })

            // A browser:write key scoped to the bound project can open a tab.
            const writeOpened = await call(
                app,
                conversationTabs,
                { token: writeToken },
                post({ projectId, url: 'https://write-key.example/' })
            )
            expect(writeOpened.status).toBe(201)
            // Recording a navigation moves the tab URL and title (the panel
            // restores the live page from these records on reopen).
            const remaining = (
                (await (await call(app, projectTabs, { cookie: editorCookie })).json()) as {
                    tabs: BrowserTabRecord[]
                }
            ).tabs[0]!
            const patched = await call(
                app,
                `${projectTabs}/${remaining.ordinal}`,
                { cookie: editorCookie },
                {
                    method: 'PATCH',
                    body: JSON.stringify({
                        url: 'https://blog.example/published',
                        title: 'Published',
                    }),
                }
            )
            expect(patched.status).toBe(200)
            expect(await patched.json()).toMatchObject({
                ordinal: remaining.ordinal,
                url: 'https://blog.example/published',
                title: 'Published',
            })
            const patchedConversation = await call(
                app,
                `${conversationTabs}/${boundTab.ordinal}`,
                { cookie: ownerCookie },
                {
                    method: 'PATCH',
                    body: JSON.stringify({ url: 'https://blog.example/final' }),
                }
            )
            expect(patchedConversation.status).toBe(200)
            expect(await patchedConversation.json()).toMatchObject({
                url: 'https://blog.example/final',
            })
            const badPatch = await call(
                app,
                `${projectTabs}/${remaining.ordinal}`,
                { cookie: editorCookie },
                { method: 'PATCH', body: JSON.stringify({ url: 'ftp://files.example/x' }) }
            )
            expect(badPatch.status).toBe(400)
            expect(
                (
                    await call(
                        app,
                        `${projectTabs}/${remaining.ordinal}`,
                        { cookie: viewerCookie },
                        {
                            method: 'PATCH',
                            body: JSON.stringify({ url: 'https://blog.example/x' }),
                        }
                    )
                ).status
            ).toBe(404)

            // Closing the conversation deletes the strip with it.
            await conversations.remove(ownerId, 'tabs-conversation')
            expect((await call(app, conversationTabs, { cookie: ownerCookie })).status).toBe(404)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
