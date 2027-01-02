import { expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { assistantPersonToken } from '@postdot/core'
import {
    createAccessStore,
    createAssistantConnectionsStore,
    createInstallationLabsSettingsStore,
    createManualStore,
    createNotificationStore,
    createSecretCipher,
    createSharedAssistantApprovalStore,
    createSharedAssistantTurnStore,
} from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createAuthenticatedElysia, createAuthRoutes } from '../../plugins/auth'
import { createProjectRealtimeRuntime } from '../projects/realtime-runtime'
import { createPublisherRuntime } from '../publishers/runtime'
import { createAssistantSettingsService } from './settings'
import { sharedProjectRefusal } from './shared-models'
import { registerSharedAssistantRoutes } from './shared-routes'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-postdot-test-secret'
const feature = 'shared-assistant-conversations'

async function fixture(withRealtime = false) {
    const opened = await openTestDatabase()
    const { database, close } = opened
    const now = 1_800_000_000_000
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'test-v1',
    })
    const settings = await createAssistantSettingsService({
        connectionsStore: createAssistantConnectionsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-assistant',
                keyId: 'test-v1',
                key: new Uint8Array(32).fill(7),
            })
        ),
    })
    const realtime = withRealtime ? createProjectRealtimeRuntime() : undefined
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        ...(realtime === undefined
            ? {}
            : {
                  userChanges: realtime.userHub,
                  onMentionsDelivered: (userIds: readonly string[]) =>
                      realtime.userHub.publishMentionsChanged?.(userIds),
              }),
        manualStore: { now: () => now },
        notifications: createNotificationStore(database, { now: () => now }),
        accountOrigins: ['http://localhost:5173'],
        webhookResolveHostname: async () => [{ address: '93.184.216.34', family: 4 }],
        assistant: {
            settings,
            people: {} as never,
            directory: 'assistant',
            origin: baseURL,
            conversations: false,
        },
    })
    const manual = createManualStore(database, { now: () => now })
    const labs = createInstallationLabsSettingsStore(database, { now: () => now })
    return {
        app,
        database,
        access,
        manual,
        close: async () => {
            await realtime?.stop()
            await close()
        },
        realtime,
        labs,
        settings,
        toggle: (enabled: boolean) => labs.write([{ id: feature, enabled }]),
    }
}

it('answers every shared route with the Labs gate while the feature is off', async () => {
    const fixtureApp = await fixture()
    try {
        const { app } = fixtureApp
        const cookie = await signUp(app, 'owner@postdot.local', 'Owner')
        // The Assistant is not configured in this fixture either, so a switched-off Labs
        // feature still answers 403 before any route reaches its 503.
        const gated: readonly [string, string, Record<string, unknown>?][] = [
            ['GET', '/api/assistant/shared/conversations'],
            ['GET', '/api/assistant/shared/search?q=anything'],
            ['GET', '/api/assistant/shared/inbox'],
            ['GET', '/api/assistant/shared/models'],
            ['GET', '/api/assistant/shared/mention-candidates?conversationId=c1'],
            ['GET', '/api/assistant/shared/conversations/c1/events'],
            ['POST', '/api/assistant/shared/conversations'],
            ['POST', '/api/assistant/shared/conversations/c1/stop', { position: 1 }],
        ]
        for (const [method, path, sent] of gated) {
            const response = await app.handle(
                new Request(`${baseURL}${path}`, {
                    method,
                    headers: {
                        cookie,
                        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
                    },
                    ...(method === 'POST'
                        ? {
                              body: JSON.stringify(
                                  sent ?? {
                                      title: 'Launch plan',
                                      connectionId: 'connection',
                                      model: 'model',
                                      projectId: 'project-1',
                                  }
                              ),
                          }
                        : {}),
                })
            )
            expect(response.status).toBe(403)
            expect(await response.json()).toMatchObject({
                error: { code: 'labs_feature_disabled', featureId: feature },
            })
        }
    } finally {
        await fixtureApp.close()
    }
})

async function signUp(
    app: ReturnType<typeof createApp>,
    email: string,
    name: string
): Promise<string> {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({ email, name, password: 'correct-horse-battery-staple' }),
        })
    )
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0]
    if (!cookie) throw new Error(`Sign-up failed: ${response.status}`)
    return cookie
}

it('serves the shared conversation contract to two readers of one project', async () => {
    const fixtureApp = await fixture()
    try {
        const { app, database, access, manual, toggle } = fixtureApp
        const owner = await signUp(app, 'owner@postdot.local', 'Owner')
        const reader = await signUp(app, 'reader@postdot.local', 'Reader')
        const workspace = (await access.getDefaultWorkspace())!
        const userId = async (email: string) =>
            (await database.sql
                .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                .get(email))!.id
        const ownerUser = { user: { id: await userId('owner@postdot.local') } }
        const readerUser = { user: { id: await userId('reader@postdot.local') } }
        const project = await manual.createProject({
            name: 'Almanac',
            subjectId: ownerUser.user.id,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: project.project.id,
            userId: ownerUser.user.id,
        })
        await access.grantProjectUserAccess({
            projectId: project.project.id,
            userId: readerUser.user.id,
            role: 'editor',
        })
        await database.sql
            .statement(
                `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                 values (?1, ?1, 'member', 'enabled', 1, 1) on conflict do nothing`
            )
            .run(readerUser.user.id)
        await toggle(true)

        const call = async (cookie: string, path: string, init: RequestInit = {}) =>
            app.handle(
                new Request(`${baseURL}${path}`, {
                    ...init,
                    headers: {
                        cookie,
                        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                })
            )

        const created = await call(owner, '/api/assistant/shared/conversations', {
            method: 'POST',
            body: JSON.stringify({
                title: 'Launch plan',
                connectionId: 'connection',
                model: 'model',
                projectId: project.project.id,
            }),
        })
        expect(created.status).toBe(201)
        const { conversation } = (await created.json()) as { conversation: { id: string } }

        // A reader lists and reads the whole conversation.
        const listed = await call(reader, '/api/assistant/shared/conversations')
        expect(listed.status).toBe(200)
        expect(
            ((await listed.json()) as { conversations: { id: string }[] }).conversations.map(
                row => row.id
            )
        ).toEqual([conversation.id])

        // A message commits in server order, and the same send id repeats its result.
        const sent = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}/messages`,
            {
                method: 'POST',
                body: JSON.stringify({ sendId: 'send-1', content: 'Almanac checklist' }),
            }
        )
        expect(sent.status).toBe(201)
        const first = (await sent.json()) as { messageId: string; position: number }
        expect(first.position).toBe(1)
        const repeated = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}/messages`,
            {
                method: 'POST',
                body: JSON.stringify({ sendId: 'send-1', content: 'Almanac checklist' }),
            }
        )
        expect((await repeated.json()) as { messageId: string }).toMatchObject({
            messageId: first.messageId,
        })
        const conflicting = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}/messages`,
            { method: 'POST', body: JSON.stringify({ sendId: 'send-1', content: 'Other text' }) }
        )
        expect(conflicting.status).toBe(409)

        // Search reaches the committed message and keeps the private search behind.
        const search = await call(reader, '/api/assistant/shared/search?q=checklist')
        expect(search.status).toBe(200)
        const hits = (await search.json()) as {
            results: { id: string; messageId: string | null; scope: { kind: string } }[]
        }
        expect(hits.results).toHaveLength(1)
        expect(hits.results[0]).toMatchObject({
            id: conversation.id,
            messageId: first.messageId,
            scope: { kind: 'project' },
        })
        const privateSearch = await call(reader, '/api/assistant/search?q=checklist')
        expect((await privateSearch.json()) as { conversations: unknown[] }).toEqual({
            conversations: [],
        })

        // A committed message notifies a mentioned reader, never its own sender.
        const mentioned = await call(
            reader,
            `/api/assistant/shared/conversations/${conversation.id}/messages`,
            {
                method: 'POST',
                body: JSON.stringify({
                    sendId: 'send-2',
                    content: [
                        'Please review',
                        assistantPersonToken({ id: ownerUser.user.id, name: 'Owner' }),
                        assistantPersonToken({ id: readerUser.user.id, name: 'Reader' }),
                    ].join(' '),
                }),
            }
        )
        expect(mentioned.status).toBe(201)
        expect(
            (
                (await (await call(owner, '/api/assistant/shared/inbox')).json()) as {
                    unread: number
                }
            ).unread
        ).toBe(1)
        expect(
            (
                (await (await call(reader, '/api/assistant/shared/inbox')).json()) as {
                    unread: number
                }
            ).unread
        ).toBe(0)
        const candidates = await call(
            reader,
            `/api/assistant/shared/mention-candidates?conversationId=${conversation.id}`
        )
        expect(
            ((await candidates.json()) as { people: { id: string }[] }).people.map(
                person => person.id
            )
        ).toContain(readerUser.user.id)

        const detailPath = `/api/assistant/shared/conversations/${conversation.id}`
        const participants = async () =>
            (
                (await (await call(owner, detailPath)).json()) as {
                    participants: { id: string; name: string }[]
                }
            ).participants
        expect(await participants()).toMatchObject([
            { id: ownerUser.user.id, name: 'Owner' },
            { id: readerUser.user.id, name: 'Reader' },
        ])

        await toggle(false)
        expect((await call(owner, detailPath)).status).toBe(403)
        await toggle(true)
        const resumed = await (await call(owner, detailPath)).json()
        expect(resumed).toMatchObject({ status: { queued: [], running: null } })

        // Access loss hides the conversation, its history and its notice.
        await access.removeProjectUserAccess(project.project.id, readerUser.user.id)
        expect(await participants()).toMatchObject([{ id: ownerUser.user.id, name: 'Owner' }])
        const hidden = await call(reader, detailPath)
        expect(hidden.status).toBe(404)
        expect(
            (
                (await (await call(reader, '/api/assistant/shared/inbox')).json()) as {
                    unread: number
                }
            ).unread
        ).toBe(0)
        expect(
            (
                (await (await call(reader, '/api/assistant/shared/search?q=checklist')).json()) as {
                    results: unknown[]
                }
            ).results
        ).toEqual([])

        // Archiving stops work; deleting needs the archived revision and the id as confirmation.
        const archived = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}/lifecycle`,
            { method: 'POST', body: JSON.stringify({ revision: 1, state: 'archived' }) }
        )
        expect(archived.status).toBe(200)
        const wrongConfirmation = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}?revision=2&confirm=other`,
            { method: 'DELETE' }
        )
        expect(wrongConfirmation.status).toBe(400)
        const deleted = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}?revision=2&confirm=${conversation.id}`,
            { method: 'DELETE' }
        )
        expect(deleted.status).toBe(200)
        expect(
            await database.sql
                .statement<{ count: number }, []>(
                    'select count(*) as count from assistant_shared_search_messages'
                )
                .get()
        ).toEqual({ count: 0 })
        expect(
            await database.sql
                .statement<{ count: number }, []>(
                    'select count(*) as count from assistant_shared_mentions'
                )
                .get()
        ).toEqual({ count: 0 })
    } finally {
        await fixtureApp.close()
    }
})

it('bounds a user API key by its actions and lets a project key use its own route', async () => {
    const fixtureApp = await fixture()
    try {
        const { app, access, manual } = fixtureApp
        const owner = await signUp(app, 'owner@postdot.local', 'Owner')
        const workspace = (await access.getDefaultWorkspace())!
        const ownerId = (await fixtureApp.database.sql
            .statement<{ id: string }, [string]>('select id from "user" where email = ?')
            .get('owner@postdot.local'))!.id
        const project = await manual.createProject({
            name: 'Almanac',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: project.project.id,
            userId: ownerId,
        })
        await fixtureApp.toggle(true)
        const call = async (path: string, init: RequestInit = {}, cookie = owner) =>
            app.handle(
                new Request(`${baseURL}${path}`, {
                    ...init,
                    headers: {
                        cookie,
                        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                })
            )
        const key = async (input: Record<string, unknown>) =>
            (
                (await (
                    await call('/api/api-keys', { method: 'POST', body: JSON.stringify(input) })
                ).json()) as { token: string }
            ).token

        const created = await call('/api/assistant/shared/conversations', {
            method: 'POST',
            body: JSON.stringify({
                actionAccess: null,
                title: 'Launch plan',
                connectionId: 'connection',
                model: 'model',
                projectId: project.project.id,
            }),
        })
        const { conversation } = (await created.json()) as { conversation: { id: string } }
        await call(`/api/assistant/shared/conversations/${conversation.id}/messages`, {
            method: 'POST',
            body: JSON.stringify({ sendId: 'send-1', content: 'Almanac checklist' }),
        })

        const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
        const readOnly = await key({
            name: 'Reader',
            projectIds: null,
            actionAccess: ['conversation:read'],
        })
        const bounded = await app.handle(
            new Request(`${baseURL}/api/assistant/shared/search?q=checklist`, {
                headers: bearer(readOnly),
            })
        )
        expect(bounded.status).toBe(200)
        expect(((await bounded.json()) as { results: unknown[] }).results).toHaveLength(1)
        const refusedWrite = await app.handle(
            new Request(
                `${baseURL}/api/assistant/shared/conversations/${conversation.id}/messages`,
                {
                    method: 'POST',
                    headers: { ...bearer(readOnly), 'content-type': 'application/json' },
                    body: JSON.stringify({ sendId: 'send-2', content: 'Second message' }),
                }
            )
        )
        expect(refusedWrite.status).toBe(403)

        // Live updates stay a browser read, so even a reader key cannot hold the stream open.
        const refusedStream = await app.handle(
            new Request(`${baseURL}/api/assistant/shared/conversations/${conversation.id}/events`, {
                headers: bearer(readOnly),
            })
        )
        expect(refusedStream.status).toBe(403)
        expect(await refusedStream.json()).toMatchObject({
            error: { code: 'insufficient_api_key_permissions' },
        })

        // A project-restricted key reads only through the project-qualified route.
        const projectKey = await key({
            name: 'Project reader',
            projectIds: [project.project.id],
            actionAccess: ['conversation:read'],
        })
        const projectRoute = await app.handle(
            new Request(
                `${baseURL}/api/projects/${project.project.id}/assistant/shared/search?q=checklist`,
                { headers: bearer(projectKey) }
            )
        )
        expect(projectRoute.status).toBe(200)
        expect(((await projectRoute.json()) as { results: unknown[] }).results).toHaveLength(1)
        const globalRoute = await app.handle(
            new Request(`${baseURL}/api/assistant/shared/search?q=checklist`, {
                headers: bearer(projectKey),
            })
        )
        expect(globalRoute.status).toBe(403)

        // A project the key does not cover is refused on the project-qualified route too: the
        // key ceiling answers before an empty page can suggest the project simply has none.
        const elsewhere = await manual.createProject({
            name: 'Beacon',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: elsewhere.project.id,
            userId: ownerId,
        })
        for (const path of [
            `/api/projects/${elsewhere.project.id}/assistant/shared/conversations`,
            `/api/projects/${elsewhere.project.id}/assistant/shared/search?q=checklist`,
        ])
            expect(
                (
                    await app.handle(
                        new Request(`${baseURL}${path}`, { headers: bearer(projectKey) })
                    )
                ).status
            ).toBe(404)
    } finally {
        await fixtureApp.close()
    }
})

it('renames and re-models a shared conversation in one patch without dropping either', async () => {
    const fixtureApp = await fixture()
    try {
        const { app, access, manual, toggle, database } = fixtureApp
        const owner = await signUp(app, 'owner@postdot.local', 'Owner')
        const workspace = (await access.getDefaultWorkspace())!
        const ownerId = (await database.sql
            .statement<{ id: string }, [string]>('select id from "user" where email = ?')
            .get('owner@postdot.local'))!.id
        const project = await manual.createProject({
            name: 'Almanac',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: project.project.id,
            userId: ownerId,
        })
        await toggle(true)
        const call = async (path: string, init: RequestInit = {}) =>
            app.handle(
                new Request(`${baseURL}${path}`, {
                    ...init,
                    headers: {
                        cookie: owner,
                        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                })
            )
        const { conversation } = (await (
            await call('/api/assistant/shared/conversations', {
                method: 'POST',
                body: JSON.stringify({
                    title: 'Launch plan',
                    connectionId: 'connection',
                    model: 'model',
                    projectId: project.project.id,
                }),
            })
        ).json()) as { conversation: { id: string } }

        const patched = await call(`/api/assistant/shared/conversations/${conversation.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
                revision: 1,
                title: 'Launch plan v2',
                connectionId: 'connection',
                model: 'other-model',
            }),
        })
        expect(patched.status).toBe(200)
        expect(
            (
                (await patched.json()) as {
                    conversation: { title: string; model: string; connectionId: string }
                }
            ).conversation
        ).toMatchObject({
            title: 'Launch plan v2',
            model: 'other-model',
            connectionId: 'connection',
        })

        // A reasoning level on its own is a change too, and null clears it.
        const cleared = await call(`/api/assistant/shared/conversations/${conversation.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ revision: 2, reasoningLevel: null }),
        })
        expect(cleared.status).toBe(200)
        expect(
            ((await cleared.json()) as { conversation: { title: string; model: string } })
                .conversation
        ).toMatchObject({ title: 'Launch plan v2', model: 'other-model' })
    } finally {
        await fixtureApp.close()
    }
})

it('refuses a project outside the key ceiling before a route answers', () => {
    expect(sharedProjectRefusal('p2', ['p1'])).toEqual({
        error: {
            code: 'insufficient_api_key_permissions',
            message: 'This API key is not allowed to perform this action',
        },
    })
    expect(sharedProjectRefusal('p1', ['p1'])).toBeUndefined()
    expect(sharedProjectRefusal('p2', [])).toBeDefined()
    // A session, and a key with no ceiling, are bounded by live access instead.
    expect(sharedProjectRefusal('p2', null)).toBeUndefined()
    expect(sharedProjectRefusal('p2', undefined)).toBeUndefined()
})

it('replays committed turn state from a durable cursor', async () => {
    const fixtureApp = await fixture()
    try {
        const { app, access, manual, database } = fixtureApp
        const owner = await signUp(app, 'owner@postdot.local', 'Owner')
        const workspace = (await access.getDefaultWorkspace())!
        const ownerId = (await database.sql
            .statement<{ id: string }, [string]>('select id from "user" where email = ?')
            .get('owner@postdot.local'))!.id
        const project = await manual.createProject({
            name: 'Almanac',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: project.project.id,
            userId: ownerId,
        })
        await fixtureApp.toggle(true)
        const call = async (path: string, init: RequestInit = {}) =>
            app.handle(
                new Request(`${baseURL}${path}`, {
                    ...init,
                    headers: {
                        cookie: owner,
                        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                })
            )
        const { conversation } = (await (
            await call('/api/assistant/shared/conversations', {
                method: 'POST',
                body: JSON.stringify({
                    title: 'Launch plan',
                    connectionId: 'connection',
                    model: 'model',
                    projectId: project.project.id,
                }),
            })
        ).json()) as { conversation: { id: string } }
        await call(`/api/assistant/shared/conversations/${conversation.id}/messages`, {
            method: 'POST',
            body: JSON.stringify({ sendId: 'send-1', content: 'Almanac checklist' }),
        })

        const stream = await call(
            `/api/assistant/shared/conversations/${conversation.id}/events?cursor=0`
        )
        expect(stream.headers.get('content-type')).toContain('text/event-stream')
        const reader = stream.body!.getReader()
        const decoder = new TextDecoder()
        let received = ''
        while (!received.includes('event: turn')) {
            const chunk = await reader.read()
            if (chunk.done) break
            received += decoder.decode(chunk.value, { stream: true })
        }
        await reader.cancel()
        expect(received).toContain('"sequence":1')
        expect(received).toContain('"position":1')

        // A cursor past the last event replays nothing.
        const idle = await call(
            `/api/assistant/shared/conversations/${conversation.id}/events?cursor=99`
        )
        const idleReader = idle.body!.getReader()
        const first = await idleReader.read()
        await idleReader.cancel()
        expect(decoder.decode(first.value, { stream: true })).not.toContain('event: turn')
    } finally {
        await fixtureApp.close()
    }
})

it('ends an open shared conversation SSE stream immediately when shutdownSignal aborts', async () => {
    const opened = await openTestDatabase()
    try {
        const auth = createAuth(opened.database, {
            baseURL,
            secret,
            access: createAccessStore(opened.database),
            allowAdditionalSignups: 'members',
        })
        const shutdown = new AbortController()
        const app = registerSharedAssistantRoutes(createAuthenticatedElysia(auth), {
            labsSettings: { isEnabled: async () => true },
            configured: () => true,
            conversations: {} as never,
            turns: {
                subscribe: async () => (signal: AbortSignal) => ({
                    [Symbol.asyncIterator]() {
                        return {
                            next: () =>
                                new Promise<IteratorResult<never>>(resolve => {
                                    if (signal.aborted) resolve({ done: true, value: undefined })
                                    else
                                        signal.addEventListener(
                                            'abort',
                                            () => resolve({ done: true, value: undefined }),
                                            { once: true }
                                        )
                                }),
                        }
                    },
                }),
            } as never,
            approvals: {} as never,
            shutdownSignal: shutdown.signal,
        }).use(createAuthRoutes(auth))
        const signedUp = await app.handle(
            new Request(`${baseURL}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: baseURL },
                body: JSON.stringify({
                    email: 'stream-shutdown@postdot.local',
                    name: 'Shutdown Watcher',
                    password: 'correct-horse-battery-staple',
                }),
            })
        )
        const cookie = signedUp.headers.getSetCookie()[0]?.split(';')[0] ?? ''

        const response = await app.handle(
            new Request(`${baseURL}/api/assistant/shared/conversations/conv-1/events?cursor=0`, {
                headers: { cookie },
            })
        )
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toContain('text/event-stream')
        const reader = response.body!.getReader()
        const first = await reader.read()
        expect(first.done).toBe(false)

        // Aborting shutdownSignal must close the stream immediately, not wait for a 15s heartbeat.
        shutdown.abort()
        const ended = await Promise.race([
            reader.read(),
            Bun.sleep(500).then(() => 'timed-out' as const),
        ])
        expect(ended).not.toBe('timed-out')
        expect(ended !== 'timed-out' && ended.done).toBe(true)
    } finally {
        await opened.close()
    }
})

it('lets an API key approve only its owner’s parked effect, over HTTP and MCP', async () => {
    const fixtureApp = await fixture()
    try {
        const { app, access, manual, database, toggle, labs } = fixtureApp
        const owner = await signUp(app, 'owner@postdot.local', 'Owner')
        const workspace = (await access.getDefaultWorkspace())!
        const ownerId = (await database.sql
            .statement<{ id: string }, [string]>('select id from "user" where email = ?')
            .get('owner@postdot.local'))!.id
        const project = await manual.createProject({
            name: 'Almanac',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: project.project.id,
            userId: ownerId,
        })
        await toggle(true)
        const call = async (path: string, init: RequestInit = {}) =>
            app.handle(
                new Request(`${baseURL}${path}`, {
                    ...init,
                    headers: {
                        cookie: owner,
                        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                })
            )
        const { conversation } = (await (
            await call('/api/assistant/shared/conversations', {
                method: 'POST',
                body: JSON.stringify({
                    title: 'Launch plan',
                    connectionId: 'connection',
                    model: 'model',
                    projectId: project.project.id,
                }),
            })
        ).json()) as { conversation: { id: string } }

        // Park one effect per turn at the store boundary, as the worker does before a card.
        const turns = createSharedAssistantTurnStore(database)
        const approvals = createSharedAssistantApprovalStore(database, {
            labsEnabled: () => labs.isEnabled(feature),
        })
        async function park(callId: string, sendId: string) {
            const admitted = await turns.admit(
                { userId: ownerId },
                conversation.id,
                sendId,
                'Draft it.'
            )
            if (admitted.kind !== 'accepted') throw new Error(`admit ${admitted.kind}`)
            const claimed = (await turns.claimNext(conversation.id))!
            const parked = await approvals.request(claimed.run, {
                callId,
                tool: 'create_draft',
                snapshot: JSON.stringify({ name: 'create_draft', arguments: {} }),
                targetKey: `create_draft|${project.project.id}|`,
                targetRevision: null,
            })
            if (parked === null) throw new Error('park failed')
            return claimed.run.position
        }
        const firstPosition = await park('call-http', 'send-http')

        const key = async (input: Record<string, unknown>) =>
            (
                (await (
                    await call('/api/api-keys', { method: 'POST', body: JSON.stringify(input) })
                ).json()) as { token: string }
            ).token
        const bearer = (token: string) => ({
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
        })
        const decide = (token: string, callId: string, position: number) =>
            app.handle(
                new Request(
                    `${baseURL}/api/assistant/shared/conversations/${conversation.id}/approvals/${callId}/approve`,
                    { method: 'POST', headers: bearer(token), body: JSON.stringify({ position }) }
                )
            )

        // Write and manage never imply approval: only the explicit capability decides.
        const writerKey = await key({
            name: 'Writer',
            projectIds: null,
            actionAccess: ['conversation:read', 'conversation:write'],
        })
        expect((await decide(writerKey, 'call-http', firstPosition)).status).toBe(403)

        const approverKey = await key({
            name: 'Approver',
            projectIds: null,
            actionAccess: ['conversation:read', 'conversation:write', 'conversation:approve'],
        })
        const approved = await decide(approverKey, 'call-http', firstPosition)
        expect(approved.status).toBe(200)
        expect(await approved.json()).toEqual({ state: 'allowed' })

        // The same decision over MCP, with the parked card of the next turn.
        const secondPosition = await park('call-mcp', 'send-mcp')
        const mcp = async (token: string, message: Record<string, unknown>) => {
            const response = await app.handle(
                new Request(`${baseURL}/mcp?tools=all`, {
                    method: 'POST',
                    headers: {
                        authorization: `Bearer ${token}`,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify(message),
                })
            )
            expect(response.status).toBe(200)
            return (await response.json()) as {
                result?: {
                    tools?: { name: string }[]
                    content?: { text: string }[]
                    isError?: boolean
                }
            }
        }
        const listed = await mcp(approverKey, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
            params: {},
        })
        expect(listed.result?.tools?.map(tool => tool.name)).toContain(
            'decide_shared_assistant_effect'
        )

        const decided = await mcp(approverKey, {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
                name: 'decide_shared_assistant_effect',
                arguments: {
                    conversationId: conversation.id,
                    callId: 'call-mcp',
                    decision: 'approve',
                    position: secondPosition,
                    confirm: true,
                },
            },
        })
        expect(decided.result?.isError).not.toBe(true)
        expect(JSON.parse(decided.result?.content?.[0]?.text ?? '{}')).toMatchObject({
            state: 'allowed',
        })

        // While Labs is off, discovery hides the shared tools and calls answer unknown tool.
        await toggle(false)
        const hidden = await mcp(approverKey, {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/list',
            params: {},
        })
        expect(
            hidden.result?.tools?.map(tool => tool.name).some(name => name.includes('shared'))
        ).toBe(false)
        const refusedCall = await mcp(approverKey, {
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: {
                name: 'list_shared_assistant_conversations',
                arguments: { confirm: true },
            },
        })
        expect(JSON.stringify(refusedCall)).toContain('Unknown tool')
    } finally {
        await fixtureApp.close()
    }
})

it('falls back to the installation default connection and model on create', async () => {
    const fixtureApp = await fixture()
    try {
        const { app, access, manual, database, settings } = fixtureApp
        const owner = await signUp(app, 'owner@postdot.local', 'Owner')
        const workspace = (await access.getDefaultWorkspace())!
        const ownerId = (await database.sql
            .statement<{ id: string }, [string]>('select id from "user" where email = ?')
            .get('owner@postdot.local'))!.id
        const project = await manual.createProject({
            name: 'Almanac',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: project.project.id,
            userId: ownerId,
        })
        await fixtureApp.toggle(true)
        const create = (body: Record<string, unknown>) =>
            app.handle(
                new Request(`${baseURL}/api/assistant/shared/conversations`, {
                    method: 'POST',
                    headers: { cookie: owner, 'content-type': 'application/json' },
                    body: JSON.stringify(body),
                })
            )

        const models = () =>
            app.handle(
                new Request(`${baseURL}/api/assistant/shared/models`, {
                    headers: { cookie: owner },
                })
            )
        expect((await models()).status).toBe(503)

        // No default is configured yet: naming neither connection nor model cannot create.
        const refused = await create({ title: 'No default', projectId: project.project.id })
        expect(refused.status).toBe(503)

        // One side alone is rejected on create: the two are stored as a pair.
        for (const half of [{ connectionId: 'connection' }, { model: 'model' }]) {
            const rejected = await create({
                title: 'Half a pair',
                projectId: project.project.id,
                ...half,
            })
            expect(rejected.status).toBe(400)
            expect(await rejected.json()).toMatchObject({
                error: { code: 'invalid_selection' },
            })
        }

        const connection = await settings.createConnection({
            provider: 'openai',
            label: 'Fixture',
            models: [{ id: 'fixture-model' }],
            apiKey: 'sk-fixture',
        })
        await settings.save({
            enabled: true,
            limits: { maxRunning: 4, maxTurns: 12, answerTimeoutSeconds: 120, retentionDays: 90 },
        })
        // What a conversation can be switched to, by name: neither the address nor the key.
        const offered = await models()
        expect(offered.status).toBe(200)
        expect(await offered.json()).toEqual({
            connections: [
                {
                    id: connection.connection.id,
                    label: 'Fixture',
                    models: [{ id: 'fixture-model' }],
                },
            ],
            default: { connectionId: connection.connection.id, model: 'fixture-model' },
        })
        const created = await create({ title: 'With default', projectId: project.project.id })
        expect(created.status).toBe(201)
        const createdBody = (await created.json()) as {
            conversation: { id: string; revision: number; connectionId: string; model: string }
        }
        expect(createdBody.conversation).toMatchObject({
            connectionId: connection.connection.id,
            model: 'fixture-model',
        })

        // The same pairing rule holds on update, for either side alone.
        for (const half of [{ connectionId: 'other-connection' }, { model: 'other-model' }]) {
            const rejected = await app.handle(
                new Request(
                    `${baseURL}/api/assistant/shared/conversations/${createdBody.conversation.id}`,
                    {
                        method: 'PATCH',
                        headers: { cookie: owner, 'content-type': 'application/json' },
                        body: JSON.stringify({
                            revision: createdBody.conversation.revision,
                            ...half,
                        }),
                    }
                )
            )
            expect(rejected.status).toBe(400)
            expect(await rejected.json()).toMatchObject({
                error: { code: 'invalid_selection' },
            })
        }
    } finally {
        await fixtureApp.close()
    }
})

it('narrows scope by patch at the API layer and hides the conversation from the narrower audience', async () => {
    const fixtureApp = await fixture()
    try {
        const { app, access, manual, database } = fixtureApp
        const owner = await signUp(app, 'owner@postdot.local', 'Owner')
        const reader = await signUp(app, 'reader@postdot.local', 'Reader')
        const workspace = (await access.getDefaultWorkspace())!
        const userId = async (email: string) =>
            (await database.sql
                .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                .get(email))!.id
        const ownerId = await userId('owner@postdot.local')
        const readerId = await userId('reader@postdot.local')
        const first = await manual.createProject({
            name: 'Almanac',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        const second = await manual.createProject({
            name: 'Beacon',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        for (const entry of [first, second])
            await access.ensureProjectOwnerMembership({
                projectId: entry.project.id,
                userId: ownerId,
            })
        await access.grantProjectUserAccess({
            projectId: first.project.id,
            userId: readerId,
            role: 'editor',
        })
        await database.sql
            .statement(
                `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                 values (?1, ?1, 'member', 'enabled', 1, 1) on conflict do nothing`
            )
            .run(readerId)
        await fixtureApp.toggle(true)
        const call = async (cookie: string, path: string, init: RequestInit = {}) =>
            app.handle(
                new Request(`${baseURL}${path}`, {
                    ...init,
                    headers: {
                        cookie,
                        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                })
            )
        const { conversation } = (await (
            await call(owner, '/api/assistant/shared/conversations', {
                method: 'POST',
                body: JSON.stringify({
                    title: 'Launch plan',
                    connectionId: 'connection',
                    model: 'model',
                    projectId: first.project.id,
                }),
            })
        ).json()) as { conversation: { id: string; revision: number } }
        expect(
            (await call(reader, `/api/assistant/shared/conversations/${conversation.id}`)).status
        ).toBe(200)

        // Narrowing adds Beacon as a requirement: the current scope renames, history stays.
        const patched = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}`,
            {
                method: 'PATCH',
                body: JSON.stringify({
                    revision: conversation.revision,
                    projectId: second.project.id,
                }),
            }
        )
        expect(patched.status).toBe(200)
        expect(
            ((await patched.json()) as { conversation: { scope: unknown } }).conversation.scope
        ).toEqual({ kind: 'project', projectId: second.project.id })
        // The reader of Almanac alone no longer satisfies every scope in the history.
        expect(
            (await call(reader, `/api/assistant/shared/conversations/${conversation.id}`)).status
        ).toBe(404)

        const privated = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}`,
            {
                method: 'PATCH',
                body: JSON.stringify({ revision: conversation.revision + 1, private: true }),
            }
        )
        expect(privated.status).toBe(200)
        expect(
            ((await privated.json()) as { conversation: { scope: unknown } }).conversation.scope
        ).toEqual({ kind: 'private' })
        // The owner still reads it; a private conversation never becomes shared again.
        const reopened = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}`,
            {
                method: 'PATCH',
                body: JSON.stringify({
                    revision: conversation.revision + 2,
                    projectId: first.project.id,
                }),
            }
        )
        expect(reopened.status).toBe(409)
    } finally {
        await fixtureApp.close()
    }
})

it('wakes the shared worker when an approval is allowed or declined', async () => {
    const opened = await openTestDatabase()
    try {
        const auth = createAuth(opened.database, {
            baseURL,
            secret,
            access: createAccessStore(opened.database),
            allowAdditionalSignups: 'members',
        })
        let wakes = 0
        const decisions: boolean[] = []
        const app = registerSharedAssistantRoutes(createAuthenticatedElysia(auth), {
            labsSettings: { isEnabled: async () => true },
            configured: () => true,
            conversations: {} as never,
            turns: {} as never,
            approvals: {
                decide: async (
                    _principal: unknown,
                    _conversationId: string,
                    _position: number,
                    _callId: string,
                    allow: boolean
                ) => {
                    decisions.push(allow)
                    return { kind: 'decided' }
                },
            } as never,
            wake: () => {
                wakes++
            },
        }).use(createAuthRoutes(auth))
        const signedUp = await app.handle(
            new Request(`${baseURL}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: baseURL },
                body: JSON.stringify({
                    email: 'decider@postdot.local',
                    name: 'Decider',
                    password: 'correct-horse-battery-staple',
                }),
            })
        )
        const cookie = signedUp.headers.get('set-cookie')?.split(';', 1)[0]
        if (!cookie) throw new Error(`Sign-up failed: ${signedUp.status}`)
        const decide = (decision: 'approve' | 'decline', callId: string) =>
            app.handle(
                new Request(
                    `${baseURL}/api/assistant/shared/conversations/c1/approvals/${callId}/${decision}`,
                    {
                        method: 'POST',
                        headers: { cookie, 'content-type': 'application/json', origin: baseURL },
                        body: JSON.stringify({ position: 1 }),
                    }
                )
            )

        const allowed = await decide('approve', 'call-1')
        expect(allowed.status).toBe(200)
        expect(await allowed.json()).toEqual({ state: 'allowed' })
        expect(wakes).toBe(1)

        const declined = await decide('decline', 'call-2')
        expect(declined.status).toBe(200)
        expect(await declined.json()).toEqual({ state: 'declined' })
        expect(wakes).toBe(2)
        expect(decisions).toEqual([true, false])
    } finally {
        await opened.close()
    }
})

it('delivers a realtime wakeup to a mentioned reader on the user stream', async () => {
    const fixtureApp = await fixture(true)
    try {
        const { app, database, access, manual, toggle } = fixtureApp
        const owner = await signUp(app, 'owner@postdot.local', 'Owner')
        const reader = await signUp(app, 'reader@postdot.local', 'Reader')
        const workspace = (await access.getDefaultWorkspace())!
        const userId = async (email: string) =>
            (await database.sql
                .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                .get(email))!.id
        const ownerId = await userId('owner@postdot.local')
        const readerId = await userId('reader@postdot.local')
        const project = await manual.createProject({
            name: 'Almanac',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: project.project.id,
            userId: ownerId,
        })
        await access.grantProjectUserAccess({
            projectId: project.project.id,
            userId: readerId,
            role: 'editor',
        })
        await database.sql
            .statement(
                `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                 values (?1, ?1, 'member', 'enabled', 1, 1) on conflict do nothing`
            )
            .run(readerId)
        await toggle(true)

        const call = async (cookie: string, path: string, init: RequestInit = {}) =>
            app.handle(
                new Request(`${baseURL}${path}`, {
                    ...init,
                    headers: {
                        cookie,
                        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                })
            )

        const created = await call(owner, '/api/assistant/shared/conversations', {
            method: 'POST',
            body: JSON.stringify({
                title: 'Launch plan',
                connectionId: 'connection',
                model: 'model',
                projectId: project.project.id,
            }),
        })
        expect(created.status).toBe(201)
        const { conversation } = (await created.json()) as { conversation: { id: string } }

        // The reader's user stream is open before the mention is created.
        const streamController = new AbortController()
        const stream = await app.handle(
            new Request(`${baseURL}/api/notifications/events`, {
                headers: { cookie: reader },
                signal: streamController.signal,
            })
        )
        expect(stream.status).toBe(200)
        const streamReader = stream.body!.getReader()
        const decoder = new TextDecoder()
        let received = ''
        const wakeup = (async () => {
            while (!received.includes('user.mentions-changed')) {
                const chunk = await streamReader.read()
                if (chunk.done) break
                received += decoder.decode(chunk.value, { stream: true })
            }
            return received
        })()

        const mentioned = await call(
            owner,
            `/api/assistant/shared/conversations/${conversation.id}/messages`,
            {
                method: 'POST',
                body: JSON.stringify({
                    sendId: 'send-mention-1',
                    content: [
                        'Please review',
                        assistantPersonToken({ id: readerId, name: 'Reader' }),
                    ].join(' '),
                }),
            }
        )
        expect(mentioned.status).toBe(201)

        const frames = await Promise.race([
            wakeup,
            new Promise<string>(resolve => setTimeout(() => resolve(received), 5_000)),
        ])
        streamController.abort()
        expect(frames).toContain('event: user.mentions-changed')
        expect(frames).toContain(readerId)
    } finally {
        await fixtureApp.close()
    }
})

it('closes an open shared conversation event stream when the caller session is revoked', async () => {
    const fixtureApp = await fixture()
    try {
        const { app, access, manual, database } = fixtureApp
        const owner = await signUp(app, 'owner-stream@postdot.local', 'Owner')
        const reader = await signUp(app, 'reader-stream@postdot.local', 'Reader')
        const workspace = (await access.getDefaultWorkspace())!
        const ownerId = (await database.sql
            .statement<{ id: string }, [string]>('select id from "user" where email = ?')
            .get('owner-stream@postdot.local'))!.id
        const readerId = (await database.sql
            .statement<{ id: string }, [string]>('select id from "user" where email = ?')
            .get('reader-stream@postdot.local'))!.id
        const project = await manual.createProject({
            name: 'Stream Revoke',
            subjectId: ownerId,
            displayName: 'Owner',
            workspaceId: workspace.id,
        })
        await access.ensureProjectOwnerMembership({
            projectId: project.project.id,
            userId: ownerId,
        })
        await access.grantProjectUserAccess({
            projectId: project.project.id,
            userId: readerId,
            role: 'viewer',
            actorUserId: ownerId,
        })
        await fixtureApp.toggle(true)

        const created = await app.handle(
            new Request(`${baseURL}/api/assistant/shared/conversations`, {
                method: 'POST',
                headers: { cookie: owner, 'content-type': 'application/json' },
                body: JSON.stringify({
                    title: 'Secret plan',
                    connectionId: 'connection',
                    model: 'model',
                    projectId: project.project.id,
                }),
            })
        )
        expect(created.status).toBe(201)
        const { conversation } = (await created.json()) as { conversation: { id: string } }

        const stream = await app.handle(
            new Request(
                `${baseURL}/api/assistant/shared/conversations/${conversation.id}/events?cursor=0`,
                { headers: { cookie: reader } }
            )
        )
        expect(stream.status).toBe(200)
        const streamReader = stream.body!.getReader()
        const decoder = new TextDecoder()

        // Read the initial connected comment.
        const initial = await streamReader.read()
        expect(initial.done).toBe(false)

        // Revoke the reader's session (sign out).
        const signOut = await app.handle(
            new Request(`${baseURL}/api/auth/sign-out`, {
                method: 'POST',
                headers: { cookie: reader, origin: baseURL, 'content-type': 'application/json' },
                body: JSON.stringify({}),
            })
        )
        expect(signOut.status).toBe(200)

        // Owner posts a new message after reader signed out.
        const sent = await app.handle(
            new Request(
                `${baseURL}/api/assistant/shared/conversations/${conversation.id}/messages`,
                {
                    method: 'POST',
                    headers: { cookie: owner, 'content-type': 'application/json' },
                    body: JSON.stringify({ sendId: 'send-after-signout', content: 'Confidential' }),
                }
            )
        )
        expect(sent.status).toBe(201)

        // Stream must close without delivering the post-revocation turn event.
        let received = ''
        const closed = await Promise.race([
            (async () => {
                while (true) {
                    const chunk = await streamReader.read()
                    if (chunk.done) return true
                    received += decoder.decode(chunk.value, { stream: true })
                }
            })(),
            new Promise<boolean>(resolve => setTimeout(() => resolve(false), 2_500)),
        ])
        expect(closed).toBe(true)
        expect(received).not.toContain('event: turn')
    } finally {
        await fixtureApp.close()
    }
})
