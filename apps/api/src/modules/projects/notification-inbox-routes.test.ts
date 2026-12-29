import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createEventJournalStore, createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { createProjectRealtimeRuntime } from './realtime-runtime'
import { readFrame } from './realtime-stream-reader'

/**
 * The notification inbox is the key owner's own. A key reads and marks only its owner's
 * notices, needs the notifications capability, and a key limited to some projects uses the
 * project-qualified inbox rather than the personal one.
 */

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
    const f = await setup()
    try {
        await run(f)
    } finally {
        await f.realtime.stop()
        await closeTestDatabase(f.database)
    }
}

async function setup() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'notification-inbox-test-secret-over-thirty-two',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'notification-inbox',
    })
    const realtime = createProjectRealtimeRuntime()
    const app = createApp({
        userChanges: realtime.userHub,
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
    })
    let cookie = ''
    const call = (
        path: string,
        method = 'GET',
        body?: unknown,
        credential = cookie,
        cursor?: string
    ) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: {
                    origin,
                    ...(cursor ? { 'last-event-id': cursor } : {}),
                    'content-type': 'application/json',
                    ...(credential.startsWith('Bearer ')
                        ? { authorization: credential }
                        : { cookie: credential }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    const signup = async (email: string) => {
        const response = await call(
            '/api/auth/sign-up/email',
            'POST',
            { name: 'Inbox owner', email, password: 'notification-inbox-password-123' },
            ''
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { user: { id: string } }
        return { id: body.user.id, cookie: response.headers.get('set-cookie')!.split(';', 1)[0]! }
    }
    const owner = await signup('notification-inbox@postdot.local')
    cookie = owner.cookie
    const projectResponse = await call('/api/projects', 'POST', {
        name: 'Notification inbox project',
        timeZone: 'UTC',
    })
    expect(projectResponse.status).toBe(201)
    const projectId = ((await projectResponse.json()) as { project: { id: string } }).project.id
    const key = async (actions: string[], projectIds: readonly string[] | null = null) => {
        const response = await call('/api/api-keys', 'POST', {
            name: 'Inbox access',
            projectIds,
            actionAccess: actions,
        })
        expect(response.status).toBe(201)
        return `Bearer ${((await response.json()) as { token: string }).token}`
    }
    return {
        database,
        access,
        call,
        projectId,
        owner,
        realtime,
        root: `/api/projects/${projectId}`,
        key,
    }
}

test('an open session learns of reads and archives from another client', async () => {
    await fixture(async f => {
        const writer = await f.key(['notifications:write'])
        const journal = createEventJournalStore(f.database)
        const actor = await f.database.sql
            .statement<{ id: string }, [string, string]>(
                'select id from actors where project_id = ?1 and subject_id = ?2'
            )
            .get(f.projectId, f.owner.id)
        const cursor = await journal.latestCursor()
        await journal.append({
            projectId: f.projectId,
            actorId: actor!.id,
            name: 'publication.execution.failed',
            version: 1,
            subject: { type: 'publication', id: 'failed-post' },
            occurredAt: now,
        })
        const store = createNotificationStore(f.database)
        await store.project(f.projectId)
        const notice = (await store.listForUser({ userId: f.owner.id })).items[0]!

        for (const path of [
            `/api/notifications/${notice.id}/read`,
            `${f.root}/notifications/${notice.id}/archive`,
        ]) {
            // Leave the opening comment buffered until the write commits. The replayed
            // publication gives the next frame a deterministic boundary even without a signal.
            const stream = await f.call(
                '/api/notifications/events',
                'GET',
                undefined,
                f.owner.cookie,
                cursor!
            )
            const reader = stream.body!.getReader()
            try {
                expect((await f.call(path, 'POST', undefined, writer)).status).toBe(200)
                expect((await readFrame(reader)).text).toContain('event: user.resync-required')
            } finally {
                await reader.cancel()
            }
        }
        expect(await (await f.call('/api/notifications')).json()).toMatchObject({
            notifications: [],
            totalUnreadCount: 0,
        })
    })
})

test('a key reads and marks its owner inbox with the notifications capability', async () => {
    await fixture(async f => {
        expect((await f.call('/api/notifications', 'GET', undefined, '')).status).toBe(401)

        const readKey = await f.key(['notifications:read'])
        const inbox = await f.call('/api/notifications', 'GET', undefined, readKey)
        expect(inbox.status).toBe(200)
        expect(await inbox.json()).toMatchObject({
            notifications: [],
            unreadCount: 0,
            totalUnreadCount: 0,
            nextCursor: null,
        })

        // A project-read key is not a notification key.
        const projectKey = await f.key(['project:read'])
        const refused = await f.call('/api/notifications', 'GET', undefined, projectKey)
        expect(refused.status).toBe(403)
        expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
            'insufficient_api_key_permissions'
        )

        // Marking read is a write on the same inbox, and needs its capability.
        expect(
            (
                await f.call(
                    '/api/notifications/missing/read',
                    'POST',
                    undefined,
                    await f.key(['notifications:read'])
                )
            ).status
        ).toBe(403)
        expect(
            (
                await f.call(
                    '/api/notifications/missing/read',
                    'POST',
                    undefined,
                    await f.key(['notifications:write'])
                )
            ).status
        ).toBe(404)
    })
})

test('a key limited to some projects uses the project inbox and its preferences', async () => {
    await fixture(async f => {
        const restricted = await f.key(['notifications:read', 'notifications:write'], [f.projectId])

        // The personal inbox spans every project the owner can read, so it stays closed.
        expect((await f.call('/api/notifications', 'GET', undefined, restricted)).status).toBe(403)

        const inbox = await f.call(`${f.root}/notifications`, 'GET', undefined, restricted)
        expect(inbox.status).toBe(200)
        expect(await inbox.json()).toMatchObject({ notifications: [] })
        expect(
            (await f.call(`${f.root}/notifications/missing/read`, 'POST', undefined, restricted))
                .status
        ).toBe(404)

        const saved = await f.call(
            `${f.root}/notification-preferences/publication_failed`,
            'PATCH',
            { inAppEnabled: false },
            restricted
        )
        expect(saved.status).toBe(200)
        expect(await saved.json()).toEqual({ kind: 'publication_failed', inAppEnabled: false })
        const preferences = await f.call(
            `${f.root}/notification-preferences`,
            'GET',
            undefined,
            restricted
        )
        expect(await preferences.json()).toMatchObject({
            preferences: expect.arrayContaining([
                { kind: 'publication_failed', inAppEnabled: false },
            ]),
        })
    })
})
