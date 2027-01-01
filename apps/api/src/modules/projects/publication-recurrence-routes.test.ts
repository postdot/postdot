import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedWorkspaceMember } from '@postdot/db/testing'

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
    cookie: string,
    init: { method?: string; body?: unknown } = {}
) {
    return app.handle(
        new Request(`${baseURL}${path}`, {
            method: init.method ?? 'GET',
            headers: { cookie, 'content-type': 'application/json', origin: baseURL },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
        })
    )
}

describe('publication recurrence routes', () => {
    it('sets and clears evergreen recurrence for editors, and refuses viewers', async () => {
        const testDatabase = await openTestDatabase()
        const { database } = testDatabase
        const publisher = createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey: new Uint8Array(32).fill(7),
            publisherEncryptionKeyId: 'test-v1',
        })
        const access = createAccessStore(database, { now: () => now })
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
            manualStore: { now: () => now },
            notifications: createNotificationStore(database, { now: () => now + 1_000 }),
        })
        try {
            const ownerCookie = await signUp(app, 'recurrence-owner@postdot.local')
            const viewerCookie = await signUp(app, 'recurrence-viewer@postdot.local')
            const projectResponse = await call(app, '/api/projects', ownerCookie, {
                method: 'POST',
                body: { name: 'Evergreen' },
            })
            expect(projectResponse.status).toBe(201)
            const { project } = (await projectResponse.json()) as { project: { id: string } }
            const workspaceId = (await access.getProjectWorkspaceId(project.id))!
            const viewerId = (await database.sql
                .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                .get('recurrence-viewer@postdot.local'))!.id
            await seedWorkspaceMember(database, workspaceId, viewerId)
            await access.grantProjectUserAccess({
                projectId: project.id,
                userId: viewerId,
                role: 'viewer',
            })

            const channelResponse = await call(
                app,
                `/api/projects/${project.id}/channels`,
                ownerCookie,
                { method: 'POST', body: { name: 'Destination' } }
            )
            expect(channelResponse.status).toBe(201)
            const { channel } = (await channelResponse.json()) as { channel: { id: string } }
            const postResponse = await call(app, `/api/projects/${project.id}/posts`, ownerCookie, {
                method: 'POST',
                body: {
                    sourceContent: {
                        body: { text: 'Timeless guide', format: 'plain_text' },
                        media: [],
                    },
                    publications: [
                        {
                            channelId: channel.id,
                            deliveryMode: 'manual',
                            targetContent: { body: 'Timeless guide', media: [] },
                            scheduledAt: now,
                        },
                    ],
                },
            })
            expect(postResponse.status).toBe(201)
            const { publications } = (await postResponse.json()) as {
                publications: { id: string }[]
            }
            const publicationId = publications[0]!.id
            const recurrencePath = `/api/projects/${project.id}/publications/${publicationId}/recurrence`

            const tooShort = await call(app, recurrencePath, ownerCookie, {
                method: 'PUT',
                body: { enabled: true, intervalDays: 3 },
            })
            expect(tooShort.status).toBe(422)

            const viewerAttempt = await call(app, recurrencePath, viewerCookie, {
                method: 'PUT',
                body: { enabled: true, intervalDays: 14 },
            })
            expect(viewerAttempt.status).toBe(403)

            const enabled = await call(app, recurrencePath, ownerCookie, {
                method: 'PUT',
                body: { enabled: true, intervalDays: 14, maxRuns: 3 },
            })
            expect(enabled.status).toBe(200)
            expect(await enabled.json()).toMatchObject({
                publication: {
                    id: publicationId,
                    recurrence: {
                        cadence: { kind: 'interval', intervalDays: 14 },
                        maxRuns: 3,
                        endsAt: null,
                        paused: false,
                        variants: [],
                        rotation: 'ordered',
                        runCount: 0,
                        active: true,
                    },
                },
            })

            const weekly = await call(app, recurrencePath, ownerCookie, {
                method: 'PUT',
                body: {
                    enabled: true,
                    cadenceKind: 'weekday',
                    weekday: 1,
                    time: '09:00',
                    maxRuns: null,
                    endsAt: now + 90 * 86_400_000,
                    paused: true,
                    variants: ['Timeless guide', 'Another telling.'],
                    rotation: 'shuffle',
                },
            })
            expect(weekly.status).toBe(200)
            expect(await weekly.json()).toMatchObject({
                publication: {
                    id: publicationId,
                    recurrence: {
                        cadence: { kind: 'weekday', weekday: 1, time: '09:00' },
                        maxRuns: null,
                        endsAt: now + 90 * 86_400_000,
                        paused: true,
                        variants: ['Timeless guide', 'Another telling.'],
                        rotation: 'shuffle',
                        runCount: 0,
                        active: true,
                    },
                },
            })

            const backToInterval = await call(app, recurrencePath, ownerCookie, {
                method: 'PUT',
                body: {
                    enabled: true,
                    intervalDays: 14,
                    maxRuns: 3,
                    endsAt: null,
                    paused: false,
                    variants: [],
                    rotation: 'ordered',
                },
            })
            expect(backToInterval.status).toBe(200)

            const editor = await call(
                app,
                `/api/projects/${project.id}/publications/${publicationId}/editor`,
                ownerCookie
            )
            expect(editor.status).toBe(200)
            expect(await editor.json()).toMatchObject({
                editor: {
                    publication: {
                        recurrence: {
                            cadence: { kind: 'interval', intervalDays: 14 },
                            maxRuns: 3,
                            endsAt: null,
                            paused: false,
                            variants: [],
                            rotation: 'ordered',
                            runCount: 0,
                            active: true,
                        },
                    },
                },
            })

            const list = await call(
                app,
                `/api/projects/${project.id}/publications?state=scheduled`,
                ownerCookie
            )
            expect(list.status).toBe(200)
            expect(await list.json()).toMatchObject({
                publications: [
                    {
                        id: publicationId,
                        recurrence: {
                            cadence: { kind: 'interval', intervalDays: 14 },
                            maxRuns: 3,
                            endsAt: null,
                            paused: false,
                            variants: [],
                            rotation: 'ordered',
                            runCount: 0,
                            active: true,
                        },
                    },
                ],
            })

            const missing = await call(
                app,
                `/api/projects/${project.id}/publications/no-such-publication/recurrence`,
                ownerCookie,
                { method: 'PUT', body: { enabled: true, intervalDays: 14 } }
            )
            expect(missing.status).toBe(404)

            // A draft-only API key (publication:manage without publication:dispatch) cannot enable
            // recurrence, but can still disable an existing rule; adding publication:dispatch allows enabling.
            const makeKey = async (name: string, actionAccess: string[]) => {
                const res = await call(app, '/api/api-keys', ownerCookie, {
                    method: 'POST',
                    body: { name, projectIds: [project.id], actionAccess },
                })
                expect(res.status).toBe(201)
                return ((await res.json()) as { token: string }).token
            }
            const callWithToken = (token: string, body: unknown) =>
                app.handle(
                    new Request(`${baseURL}${recurrencePath}`, {
                        method: 'PUT',
                        headers: {
                            authorization: `Bearer ${token}`,
                            'content-type': 'application/json',
                        },
                        body: JSON.stringify(body),
                    })
                )
            const manageOnlyToken = await makeKey('Draft only', ['publication:manage'])
            const dispatchToken = await makeKey('Scheduler', [
                'publication:manage',
                'publication:dispatch',
            ])

            const manageEnable = await callWithToken(manageOnlyToken, {
                enabled: true,
                intervalDays: 14,
            })
            expect(manageEnable.status).toBe(403)
            expect(await manageEnable.json()).toMatchObject({
                error: { code: 'insufficient_api_key_permissions' },
            })

            const manageDisable = await callWithToken(manageOnlyToken, { enabled: false })
            expect(manageDisable.status).toBe(200)
            expect(await manageDisable.json()).toMatchObject({
                publication: { id: publicationId, recurrence: null },
            })

            const dispatchEnable = await callWithToken(dispatchToken, {
                enabled: true,
                intervalDays: 21,
                maxRuns: 4,
            })
            expect(dispatchEnable.status).toBe(200)
            expect(await dispatchEnable.json()).toMatchObject({
                publication: {
                    id: publicationId,
                    recurrence: {
                        cadence: { kind: 'interval', intervalDays: 21 },
                        maxRuns: 4,
                        endsAt: null,
                        paused: false,
                        variants: [],
                        rotation: 'ordered',
                        runCount: 0,
                        active: true,
                    },
                },
            })

            const disabled = await call(app, recurrencePath, ownerCookie, {
                method: 'PUT',
                body: { enabled: false },
            })
            expect(disabled.status).toBe(200)
            expect(await disabled.json()).toMatchObject({
                publication: { id: publicationId, recurrence: null },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
