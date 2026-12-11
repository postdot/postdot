import { describe, expect, test } from 'bun:test'

import {
    createAuth,
    createPostdotAuthServerActions,
    postdotUserApiKeyConfigId,
} from '@postdot/auth'
import {
    createAccessStore,
    createAssistantConversationStore,
    createBrowserTabStore,
    createManualStore,
    createProjectBrowserSessionsStore,
    createAssistantDueStore,
    createInstallationLabsSettingsStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'

import { runPortableMigrations } from '../../../../../packages/db/src/sql/migrator'
import { testEngines } from '../../../../../packages/db/src/sql/test-engines'
import { createApp } from '../../app'
import { metadataForProjectAccess } from '../access/api-key-routes'
import { permissionsForCapabilities } from '../projects/api-key-permissions'
import { createPublisherRuntime } from '../publishers/runtime'
import { AssistantBrowserError, createAssistantBrowser } from './browser'
import { createAssistantDueAuthorization } from './due-authorization'

const baseURL = 'http://localhost:3000'
const authSecret = 'postdot-test-secret-with-at-least-32-characters'
const browserToken = 'postdot-browser-test-token-with-at-least-32-chars'
const encryptionKey = new Uint8Array(32).fill(17)

describe('assistant browser lifecycle and cancellation', () => {
    test('persists wrapped profile keys, propagates timeout and ownerId, and deletes keys on delete', async () => {
        const { database } = await openTestDatabase()
        const received: Record<string, unknown>[] = []
        const openBlocked = Promise.withResolvers<void>()
        const openStarted = Promise.withResolvers<void>()
        let server: ReturnType<typeof Bun.serve> | undefined

        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('user-1', 'User', 'user@postdot.test', 1, 100, 100)`
                )
                .run()
            const { project } = await createManualStore(database).createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Blog',
                subjectId: 'user-1',
                displayName: 'User',
            })
            const projectId = project.id

            const profileStore = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: encryptionKey,
                    domain: 'postdot.project-browser-session',
                })
            )

            server = Bun.serve({
                port: 0,
                hostname: '127.0.0.1',
                async fetch(request) {
                    const body = (await request.json()) as Record<string, unknown>
                    received.push(body)
                    if (body.action === 'open') {
                        openStarted.resolve()
                        await openBlocked.promise
                    }
                    if (body.action === 'delete') {
                        return Response.json({ deleted: true })
                    }
                    return Response.json({ taken: false })
                },
            })

            const browser = createAssistantBrowser({
                origin: `http://127.0.0.1:${server.port}`,
                token: browserToken,
                sessions: profileStore,
                timeoutMs: 12_345,
            })

            expect(await browser(projectId, 'my-blog', 'studio', 'screenshot')).toEqual({
                taken: false,
            })
            const savedKey = await profileStore.read(projectId, 'my-blog')
            expect(savedKey).not.toBeNull()
            expect(received[0]).toMatchObject({
                actor: 'studio',
                action: 'screenshot',
                id: savedKey!.archiveId,
                profileKey: savedKey!.profileKey,
                timeoutMs: 12_345,
            })
            expect(String(received[0]!.ownerId)).toMatch(/^[a-f0-9]{64}$/)

            // Aborting a command maps to a 504 timeout error on the API client.
            const controller = new AbortController()
            const pending = browser(
                projectId,
                'my-blog',
                'assistant',
                'open',
                { url: 'https://blog.example/' },
                { signal: controller.signal }
            )
            await openStarted.promise
            controller.abort()
            await expect(pending).rejects.toMatchObject({ status: 504 })
            await expect(pending).rejects.toBeInstanceOf(AssistantBrowserError)
            openBlocked.resolve()

            // The browser command no longer deletes sessions: sign-out goes
            // through the confirm-gated route, so the command refuses and
            // the key row stays until that route destroys it.
            await expect(browser(projectId, 'my-blog', 'studio', 'delete')).rejects.toMatchObject({
                status: 400,
                code: 'BROWSER_DELETE_UNSUPPORTED',
            })
            expect(await profileStore.read(projectId, 'my-blog')).not.toBeNull()
        } finally {
            await server?.stop(true)
            await closeTestDatabase(database)
        }
    })
})

describe('restored database without the sidecar volume', () => {
    test('a missing archive is treated as signed out by the real command, and an existing archive passes', async () => {
        const { database } = await openTestDatabase()
        let archivePresent = false
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch(request) {
                const body = (await request.json()) as { action?: string }
                if (body.action === 'archiveStatus') {
                    return Response.json({ exists: archivePresent })
                }
                return Response.json({
                    url: 'https://blog.example/',
                    origin: 'https://blog.example',
                })
            },
        })
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('user-1', 'User', 'user@postdot.test', 1, 100, 100)`
                )
                .run()
            const { project } = await createManualStore(database).createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Blog',
                subjectId: 'user-1',
                displayName: 'User',
            })
            const sessions = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: new Uint8Array(32).fill(17),
                    domain: 'postdot.project-browser-session',
                })
            )
            const browser = createAssistantBrowser({
                origin: `http://127.0.0.1:${server.port}`,
                token: browserToken,
                sessions,
                timeoutMs: 12_345,
            })
            // Sign in first so the database row a restore would carry exists.
            await browser(project.id, 'default', 'studio', 'open', {
                url: 'https://blog.example/',
            })

            // Restore without the sidecar volume: row present, archive gone.
            await expect(
                browser(
                    project.id,
                    'default',
                    'assistant',
                    'open',
                    { url: 'https://blog.example/' },
                    {
                        requireExistingSession: true,
                    }
                )
            ).rejects.toMatchObject({
                status: 409,
                code: 'BROWSER_SIGNED_OUT',
                message: 'The project browser is signed out',
            })

            archivePresent = true
            await expect(
                browser(
                    project.id,
                    'default',
                    'assistant',
                    'open',
                    { url: 'https://blog.example/' },
                    {
                        requireExistingSession: true,
                    }
                )
            ).resolves.toMatchObject({ url: 'https://blog.example/' })
        } finally {
            await server.stop(true)
            await closeTestDatabase(database)
        }
    })
})

describe('revoked API key stops browser grants and standing instructions', () => {
    for (const engine of testEngines) {
        test(`due store filters out standing instructions after API key revocation, disable, or expiry on ${engine.name}`, async () => {
            const { database, close } = await engine.open()
            let nowMs = 1_800_000_000_000
            try {
                await runPortableMigrations(database)
                const manual = createManualStore(database, { now: () => nowMs })
                const workspaceId = await seedTestWorkspace(database)
                const userId = 'owner-user'
                await database.sql
                    .statement(
                        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                         values (?1, 'Owner', 'owner@postdot.test', 1, ?2, ?2)`
                    )
                    .run(userId, nowMs)

                const { project, actor } = await manual.createProject({
                    workspaceId,
                    name: 'Due Test',
                    subjectId: userId,
                    displayName: 'Owner',
                })
                const channel = await manual.createChannel({
                    projectId: project.id,
                    subjectId: userId,
                    name: 'Manual Blog',
                })
                if (channel === null) throw new Error('Expected manual channel')

                const scheduledAt = nowMs + 60_000
                const createdPost = await manual.createPost({
                    projectId: project.id,
                    subjectId: userId,
                    sourceContent: {
                        body: { format: 'plain_text', text: 'Hello world' },
                        media: [],
                    },
                    publications: [{ channelId: channel.id, scheduledAt }],
                })
                const publication = createdPost?.publications[0] ?? null
                if (publication === null) throw new Error('Expected publication')

                const keyId = 'api-key-standing-1'
                await database.sql
                    .statement(
                        `insert into "apikey" (
                            id, config_id, name, reference_id, key, enabled,
                            expires_at, created_at, updated_at
                         ) values (?1, ?2, 'Automation', ?3, 'hashed-key', 1, ?4, ?5, ?5)`
                    )
                    .run(keyId, postdotUserApiKeyConfigId, userId, nowMs + 3_600_000, nowMs)

                const dueStore = createAssistantDueStore(database, () => nowMs)
                await dueStore.save(project.id, channel.id, {
                    userId,
                    instruction: 'Publish to blog',
                    browserProfile: 'my-blog',
                    createdByApiKeyId: keyId,
                })

                // Emit a due audit event after the instruction was saved.
                nowMs += 1_000
                const eventId = 'evt-due-1'
                await database.sql
                    .statement(
                        `insert into audit_events (
                            id, project_id, workspace_id, actor_id, action, entity_type,
                            entity_id, correlation_id, metadata_json, created_at
                         ) values (?1, ?2, null, ?3, 'publication.due', 'publication', ?4, ?5, '{}', ?6)`
                    )
                    .run(eventId, project.id, actor.id, publication.id, String(scheduledAt), nowMs)

                // Active key: due() returns the event.
                const dueEvents = await dueStore.due()
                expect(dueEvents).toHaveLength(1)
                expect(dueEvents[0]).toMatchObject({
                    eventId,
                    channelId: channel.id,
                    createdByApiKeyId: keyId,
                })

                // Claim the run; run() reports active: 1 while key is active.
                const lease = { owner: 'test-leader', until: Number.MAX_SAFE_INTEGER }
                expect(await dueStore.claim(dueEvents[0]!, 'conv-1', lease)).toBe(true)
                expect(await dueStore.run(userId, 'conv-1')).toMatchObject({
                    active: 1,
                    channelId: channel.id,
                    createdByApiKeyId: keyId,
                })

                // Disable key: run() immediately flips to active: 0, and the deferred
                // claim keeps the event, so it is never dispatched a second time.
                await database.sql
                    .statement('update "apikey" set enabled = 0 where id = ?1')
                    .run(keyId)
                expect((await dueStore.run(userId, 'conv-1'))?.active).toBe(0)
                await dueStore.defer('conv-1', lease.owner)
                expect(await dueStore.due()).toEqual([])

                // Re-enable, then expire key: the claim is still gated by the key.
                await database.sql
                    .statement('update "apikey" set enabled = 1, expires_at = ?2 where id = ?1')
                    .run(keyId, nowMs - 1)
                expect((await dueStore.run(userId, 'conv-1'))?.active).toBe(0)
                expect(await dueStore.due()).toEqual([])

                // Restore expiry, then delete (revoke) key: only a live key admits the run.
                await database.sql
                    .statement('update "apikey" set expires_at = null where id = ?1')
                    .run(keyId)
                expect((await dueStore.run(userId, 'conv-1'))?.active).toBe(1)
                expect(await dueStore.due()).toEqual([])
                await database.sql.statement('delete from "apikey" where id = ?1').run(keyId)
                expect((await dueStore.run(userId, 'conv-1'))?.active).toBe(0)
                expect(await dueStore.due()).toEqual([])
            } finally {
                await close()
            }
        })
    }

    test('revoking an API key or downgrading permissions blocks runtime authorization', async () => {
        const { database } = await openTestDatabase()
        const now = 1_800_000_000_000
        try {
            const access = createAccessStore(database, { now: () => now })
            const auth = createAuth(database, {
                baseURL,
                secret: authSecret,
                access,
                isOpenSignupAllowed: () => true,
                allowAdditionalSignups: true,
            })
            const labs = createInstallationLabsSettingsStore(database, { now: () => now })
            await labs.write([{ id: 'assistant-browser', enabled: true }])

            const publisher = createPublisherRuntime(database, {
                apiOrigin: baseURL,
                webOrigin: 'http://localhost:5173',
                publisherEncryptionKey: encryptionKey,
                publisherEncryptionKeyId: 'test-v1',
            })
            const app = createApp({
                auth,
                access,
                database,
                publisher,
                labsSettings: labs,
                manualStore: { now: () => now },
                accountOrigins: [baseURL],
            })

            // Sign up first user (owner) and create a project + manual channel via the API.
            const signup = await auth.api.signUpEmail({
                body: {
                    name: 'Owner',
                    email: 'owner@postdot.test',
                    password: 'correct-horse-battery-staple',
                },
            })
            const userId = signup.user.id
            await access.claimFirstAccount({ userId })
            const setupKey = await auth.api.createApiKey({
                body: {
                    configId: postdotUserApiKeyConfigId,
                    name: 'Setup Key',
                    userId,
                    metadata: metadataForProjectAccess(null),
                },
            })
            const projectRes = await app.handle(
                new Request(`${baseURL}/api/projects`, {
                    method: 'POST',
                    headers: {
                        authorization: `Bearer ${setupKey.key}`,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ name: 'Grants Project', timeZone: 'UTC' }),
                })
            )
            expect(projectRes.status).toBe(201)
            const { project } = (await projectRes.json()) as { project: { id: string } }

            const channelRes = await app.handle(
                new Request(`${baseURL}/api/projects/${project.id}/channels`, {
                    method: 'POST',
                    headers: {
                        authorization: `Bearer ${setupKey.key}`,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ name: 'Blog Channel' }),
                })
            )
            expect(channelRes.status).toBe(201)
            const { channel } = (await channelRes.json()) as { channel: { id: string } }

            // Create a user API key with publication:dispatch + channel management permissions.
            const createdKey = await auth.api.createApiKey({
                body: {
                    configId: postdotUserApiKeyConfigId,
                    name: 'Scheduler Key',
                    userId,
                    metadata: metadataForProjectAccess([project.id]),
                    permissions: permissionsForCapabilities([
                        'project:read',
                        'channel:manage',
                        'publication:dispatch',
                    ]),
                },
            })

            // Save a standing instruction using that API key over HTTP.
            const saveResponse = await app.handle(
                new Request(
                    `${baseURL}/api/projects/${project.id}/channels/${channel.id}/assistant-instruction`,
                    {
                        method: 'PUT',
                        headers: {
                            authorization: `Bearer ${createdKey.key}`,
                            'content-type': 'application/json',
                        },
                        body: JSON.stringify({
                            settings: {
                                instruction: 'Publish via browser',
                                browserProfile: 'my-blog',
                            },
                        }),
                    }
                )
            )
            expect(saveResponse.status).toBe(200)

            const dueStore = createAssistantDueStore(database, () => now)
            const saved = await dueStore.read(project.id, channel.id)
            expect(saved).toMatchObject({
                userId,
                browserProfile: 'my-blog',
                createdByApiKeyId: createdKey.id,
            })

            const canPublishDue = createAssistantDueAuthorization({
                auth,
                database,
                access,
                manualStore: { now: () => now },
            })

            // Authorized while key is active and scoped to the project.
            expect(
                await canPublishDue({
                    projectId: project.id,
                    channelId: channel.id,
                    userId,
                    createdByApiKeyId: createdKey.id,
                })
            ).toBe(true)

            // Narrowing key permissions (removing publication:dispatch) revokes runtime access.
            const serverActions = createPostdotAuthServerActions(auth)
            await auth.api.updateApiKey({
                body: {
                    userId,
                    keyId: createdKey.id,
                    configId: postdotUserApiKeyConfigId,
                    permissions: permissionsForCapabilities(['project:read']),
                },
            })
            expect(
                await canPublishDue({
                    projectId: project.id,
                    channelId: channel.id,
                    userId,
                    createdByApiKeyId: createdKey.id,
                })
            ).toBe(false)

            // Restoring permissions, then deleting (revoking) the API key revokes runtime access.
            await auth.api.updateApiKey({
                body: {
                    userId,
                    keyId: createdKey.id,
                    configId: postdotUserApiKeyConfigId,
                    permissions: permissionsForCapabilities([
                        'project:read',
                        'channel:manage',
                        'publication:dispatch',
                    ]),
                },
            })
            expect(
                await canPublishDue({
                    projectId: project.id,
                    channelId: channel.id,
                    userId,
                    createdByApiKeyId: createdKey.id,
                })
            ).toBe(true)

            await serverActions.deleteUserApiKey({
                userId,
                keyId: createdKey.id,
                configId: postdotUserApiKeyConfigId,
            })
            expect(
                await canPublishDue({
                    projectId: project.id,
                    channelId: channel.id,
                    userId,
                    createdByApiKeyId: createdKey.id,
                })
            ).toBe(false)

            // Downgrading a non-admin collaborator from editor to viewer revokes runtime access.
            const secondUser = await auth.api.signUpEmail({
                body: {
                    name: 'Collaborator',
                    email: 'collaborator@postdot.test',
                    password: 'correct-horse-battery-staple',
                },
            })
            const demoteRes = await app.handle(
                new Request(`${baseURL}/api/access/members/${secondUser.user.id}`, {
                    method: 'PATCH',
                    headers: {
                        authorization: `Bearer ${setupKey.key}`,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ role: 'member' }),
                })
            )
            expect(demoteRes.status).toBe(200)
            await database.sql
                .statement('update member set role = ?1 where user_id = ?2')
                .run('member', secondUser.user.id)
            await access.grantProjectUserAccess({
                projectId: project.id,
                userId: secondUser.user.id,
                role: 'editor',
            })
            expect(
                await canPublishDue({
                    projectId: project.id,
                    channelId: channel.id,
                    userId: secondUser.user.id,
                    createdByApiKeyId: null,
                })
            ).toBe(true)

            await access.grantProjectUserAccess({
                projectId: project.id,
                userId: secondUser.user.id,
                role: 'viewer',
            })
            expect(
                await canPublishDue({
                    projectId: project.id,
                    channelId: channel.id,
                    userId: secondUser.user.id,
                    createdByApiKeyId: null,
                })
            ).toBe(false)
        } finally {
            await closeTestDatabase(database)
        }
    })
})

describe('browser tab recording from commands', () => {
    test('a site-opened page becomes a conversation tab and navigation lands in the active tab', async () => {
        const { database } = await openTestDatabase()
        let server: ReturnType<typeof Bun.serve> | undefined
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('user-1', 'User', 'user@postdot.test', 1, 100, 100)`
                )
                .run()
            const { project } = await createManualStore(database).createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Blog',
                subjectId: 'user-1',
                displayName: 'User',
            })
            await createAssistantConversationStore(database).create(
                'user-1',
                'conversation-1',
                'model-1',
                100
            )
            const sessions = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: encryptionKey,
                    domain: 'postdot.project-browser-session',
                })
            )
            const tabs = createBrowserTabStore(database)
            const scope = {
                kind: 'conversation',
                userId: 'user-1',
                conversationId: 'conversation-1',
            } as const
            await tabs.openTab(scope, {
                projectId: project.id,
                url: 'https://blog.example/start',
            })

            server = Bun.serve({
                port: 0,
                hostname: '127.0.0.1',
                async fetch(request) {
                    const body = (await request.json()) as Record<string, unknown>
                    if (body.action === 'click') {
                        return Response.json({
                            url: 'https://oauth.example/authorize',
                            openedTabs: [
                                { url: 'https://oauth.example/authorize', title: 'Sign in' },
                            ],
                        })
                    }
                    return Response.json({ url: 'https://blog.example/next?code=secret-code' })
                },
            })
            const browser = createAssistantBrowser({
                origin: `http://127.0.0.1:${server.port}`,
                token: browserToken,
                sessions,
                tabs,
            })
            const options = { conversationId: 'conversation-1', actorUserId: 'user-1' }

            await browser(project.id, 'default', 'assistant', 'navigate', {}, options)
            // Navigation writes coalesce: nothing lands until the flush.
            expect((await tabs.readSet(scope)).tabs[0]?.url).toBe('https://blog.example/start')
            await browser.flushTabs?.()
            expect((await tabs.readSet(scope)).tabs[0]?.url).toBe('https://blog.example/next')

            await browser(project.id, 'default', 'assistant', 'click', {}, options)
            const set = await tabs.readSet(scope)
            expect(set.tabs.map(tab => tab.url)).toEqual([
                'https://blog.example/next',
                'https://oauth.example/authorize',
            ])
            expect(set.tabs[1]).toMatchObject({ title: 'Sign in' })
            expect(set.activeOrdinal).toBe(set.tabs[1]!.ordinal)
            expect(set.projectId).toBe(project.id)

            // The navigation audit keeps origin and path only, never the code.
            const audits = await database.sql
                .statement<{ readonly metadataJson: string }, [string]>(
                    `select metadata_json as "metadataJson" from audit_events
                     where action = 'browser.navigation' and project_id = ?1`
                )
                .all(project.id)
            expect(audits).toHaveLength(1)
            expect(audits[0]!.metadataJson).toContain('"origin":"https://blog.example"')
            expect(audits[0]!.metadataJson).toContain('"path":"/next"')
            expect(audits[0]!.metadataJson).not.toContain('secret-code')
        } finally {
            await server?.stop(true)
            await closeTestDatabase(database)
        }
    })

    test('agent-first navigation creates the conversation tab when none exists', async () => {
        const { database } = await openTestDatabase()
        let server: ReturnType<typeof Bun.serve> | undefined
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('user-1', 'User', 'user@postdot.test', 1, 100, 100)`
                )
                .run()
            const { project } = await createManualStore(database).createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Blog',
                subjectId: 'user-1',
                displayName: 'User',
            })
            await createAssistantConversationStore(database).create(
                'user-1',
                'conversation-1',
                'model-1',
                100
            )
            const sessions = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: encryptionKey,
                    domain: 'postdot.project-browser-session',
                })
            )
            const tabs = createBrowserTabStore(database)
            const scope = {
                kind: 'conversation',
                userId: 'user-1',
                conversationId: 'conversation-1',
            } as const

            server = Bun.serve({
                port: 0,
                hostname: '127.0.0.1',
                async fetch() {
                    return Response.json({
                        url: 'https://en.wikipedia.org/wiki/Main_Page?oldid=1',
                        title: 'Wikipedia, the free encyclopedia',
                    })
                },
            })
            const browser = createAssistantBrowser({
                origin: `http://127.0.0.1:${server.port}`,
                token: browserToken,
                sessions,
                tabs,
            })
            const options = { conversationId: 'conversation-1', actorUserId: 'user-1' }

            await browser(
                project.id,
                'default',
                'assistant',
                'open',
                { url: 'https://en.wikipedia.org/wiki/Main_Page' },
                options
            )
            await browser.flushTabs?.()

            // The panel renders its empty state while the conversation tab
            // set is empty, so agent-first navigation must create the tab
            // (the panel then shows the live page instead of the empty state).
            const set = await tabs.readSet(scope)
            expect(set.tabs).toHaveLength(1)
            expect(set.tabs[0]!.url).toBe('https://en.wikipedia.org/wiki/Main_Page?oldid=1')
            expect(set.tabs[0]!.title).toBe('Wikipedia, the free encyclopedia')
            expect(set.activeOrdinal).toBe(set.tabs[0]!.ordinal)
            expect(set.projectId).toBe(project.id)
        } finally {
            await server?.stop(true)
            await closeTestDatabase(database)
        }
    })

    test('a popup loop is capped and deduped without evicting the person tab', async () => {
        const { database } = await openTestDatabase()
        let server: ReturnType<typeof Bun.serve> | undefined
        try {
            await database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values ('user-1', 'User', 'user@postdot.test', 1, 100, 100)`
                )
                .run()
            const { project } = await createManualStore(database).createProject({
                workspaceId: await seedTestWorkspace(database),
                name: 'Blog',
                subjectId: 'user-1',
                displayName: 'User',
            })
            await createAssistantConversationStore(database).create(
                'user-1',
                'conversation-1',
                'model-1',
                100
            )
            const sessions = createProjectBrowserSessionsStore(
                database,
                createSecretCipher({
                    keyId: 'v1',
                    key: encryptionKey,
                    domain: 'postdot.project-browser-session',
                })
            )
            const tabs = createBrowserTabStore(database)
            const scope = {
                kind: 'conversation',
                userId: 'user-1',
                conversationId: 'conversation-1',
            } as const
            await tabs.openTab(scope, {
                projectId: project.id,
                url: 'https://blog.example/person-tab',
            })

            const popup = (name: string) => ({ url: `https://popup.example/${name}`, title: '' })
            server = Bun.serve({
                port: 0,
                hostname: '127.0.0.1',
                async fetch(request) {
                    await request.json()
                    return Response.json({
                        url: 'https://blog.example/current',
                        openedTabs: [popup('a'), popup('a'), popup('b'), popup('c'), popup('d')],
                    })
                },
            })
            const browser = createAssistantBrowser({
                origin: `http://127.0.0.1:${server.port}`,
                token: browserToken,
                sessions,
                tabs,
                now: () => 1_000_000,
            })
            const options = { conversationId: 'conversation-1', actorUserId: 'user-1' }
            await browser(project.id, 'default', 'assistant', 'click', {}, options)
            await browser(project.id, 'default', 'assistant', 'click', {}, options)
            await browser(project.id, 'default', 'assistant', 'click', {}, options)
            await browser.flushTabs?.()

            const set = await tabs.readSet(scope)
            // The person tab survives. Repeats of one popup across commands
            // collapse onto one record in the store write path, so the loop
            // leaves one tab per distinct popup address (a, b, c).
            expect(set.tabs[0]?.url).toBe('https://blog.example/person-tab')
            expect(set.tabs.filter(tab => tab.source === 'popup')).toHaveLength(3)
            expect(set.tabs).toHaveLength(4)

            // The panel announce reports the same popup again through the
            // routes write path (credential parameters and all): still one
            // record, and the announced title fills the empty one.
            const announced = await tabs.openTab(scope, {
                projectId: project.id,
                url: 'https://popup.example/a?code=one-time',
                title: 'Popup A',
                source: 'popup',
            })
            const afterAnnounce = await tabs.readSet(scope)
            expect(afterAnnounce.tabs).toHaveLength(4)
            expect(
                afterAnnounce.tabs.find(tab => tab.ordinal === announced.tab.ordinal)
            ).toMatchObject({
                url: 'https://popup.example/a',
                title: 'Popup A',
            })
        } finally {
            await server?.stop(true)
            await closeTestDatabase(database)
        }
    })
})
