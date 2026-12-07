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
} from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { createAssistantSettingsService } from './settings'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-postdot-test-secret'
const feature = 'shared-assistant-conversations'

async function fixture() {
    const opened = await openTestDatabase()
    const { database, close } = opened
    const now = 1_800_000_000_000
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, { baseURL, secret, access, allowAdditionalSignups: true })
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
    const app = createApp({
        auth,
        access,
        database,
        publisher,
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
        close,
        labs,
        toggle: (enabled: boolean) => labs.write([{ id: feature, enabled }]),
    }
}

it('answers every shared route with the Labs gate while the feature is off', async () => {
    const fixtureApp = await fixture()
    try {
        const { app } = fixtureApp
        const cookie = await signUp(app, 'owner@postdot.local', 'Owner')
        for (const [method, path] of [
            ['GET', '/api/assistant/shared/conversations'],
            ['GET', '/api/assistant/shared/search?q=anything'],
            ['GET', '/api/assistant/shared/inbox'],
            ['GET', '/api/assistant/shared/mention-candidates?conversationId=c1'],
            ['GET', '/api/assistant/shared/conversations/c1/events'],
            ['POST', '/api/assistant/shared/conversations'],
        ] as const) {
            const response = await app.handle(
                new Request(`${baseURL}${path}`, {
                    method,
                    headers: {
                        cookie,
                        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
                    },
                    ...(method === 'POST'
                        ? {
                              body: JSON.stringify({
                                  title: 'Launch plan',
                                  connectionId: 'connection',
                                  model: 'model',
                                  projectId: 'project-1',
                              }),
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

        // Access loss hides the conversation, its history and its notice.
        await access.removeProjectUserAccess(project.project.id, readerUser.user.id)
        const hidden = await call(reader, `/api/assistant/shared/conversations/${conversation.id}`)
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
    } finally {
        await fixtureApp.close()
    }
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
