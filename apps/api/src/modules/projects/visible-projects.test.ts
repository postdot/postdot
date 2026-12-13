import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import type { DatabaseHandle } from '@postdot/db'
import { createAccessStore, createManualStore, createResourceLifecycleStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { listVisibleProjects } from './visible-projects'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(9)

function countingHandle(database: DatabaseHandle) {
    const counter = { statements: 0 }
    const sql = database.sql
    const handle: DatabaseHandle = {
        sql: new Proxy(sql, {
            get(target, property) {
                if (property === 'statement') {
                    return (text: string) => {
                        counter.statements += 1
                        return target.statement(text)
                    }
                }
                const value = Reflect.get(target, property, target)
                return typeof value === 'function' ? value.bind(target) : value
            },
        }),
    }
    return { counter, handle }
}

async function createFixture() {
    const opened = await openTestDatabase()
    const { counter, handle } = countingHandle(opened.database)
    const access = createAccessStore(handle, { now: () => now })
    const manualStore = createManualStore(handle, { now: () => now })
    const lifecycle = createResourceLifecycleStore(handle)
    const auth = createAuth(handle, {
        baseURL,
        secret,
        access,
        isOpenSignupAllowed: () => true,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(handle, {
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
        database: handle,
        publisher,
        manualStore: { now: () => now },
        allowAdditionalSignups: true,
    })
    return { access, app, counter, lifecycle, manualStore, opened }
}

async function signUp(
    app: ReturnType<typeof createApp>,
    access: ReturnType<typeof createAccessStore>,
    email: string
) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name: 'Visibility fixture',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    expect(response.status).toBe(200)
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
    const membership = (await access.listInstanceMemberships()).find(
        candidate => candidate.email === email
    )
    expect(membership).toBeDefined()
    return { cookie, userId: membership!.userId }
}

async function createProject(
    app: ReturnType<typeof createApp>,
    cookie: string,
    name: string
): Promise<string> {
    const response = await app.handle(
        new Request(`${baseURL}/api/projects`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie },
            body: JSON.stringify({ name, timeZone: 'UTC' }),
        })
    )
    expect(response.status).toBe(201)
    const body = (await response.json()) as { project: { id: string } }
    return body.project.id
}

async function archive(
    lifecycle: ReturnType<typeof createResourceLifecycleStore>,
    kind: 'project' | 'workspace',
    id: string,
    replacementWorkspaceId?: string
) {
    const original = (await lifecycle.impact(kind, id))!
    await lifecycle.mutate({
        kind,
        id,
        action: 'archive',
        actorId: 'visibility-fixture',
        fingerprint: original.fingerprint,
        replacementWorkspaceId,
        authorize: async () => true,
    })
}

describe('visible project list', () => {
    it('lists the projects a member holds and answers with a constant number of statements', async () => {
        const { app, counter, lifecycle, manualStore, access, opened } = await createFixture()
        try {
            const { cookie, userId } = await signUp(app, access, 'visibility-one@postdot.local')
            const single = await createProject(app, cookie, 'Single project')

            const listFor = () =>
                listVisibleProjects({
                    access,
                    apiKeyProjectIds: undefined,
                    lifecycle,
                    manualStore,
                    userId,
                })

            expect((await listFor()).map(project => project.id)).toEqual([single])

            for (const name of ['Second project', 'Third project', 'Fourth project']) {
                await createProject(app, cookie, name)
            }

            counter.statements = 0
            const listed = await listFor()
            const statementsForFour = counter.statements
            expect(listed).toHaveLength(4)

            // Twelve more projects must not add a statement: the membership, lifecycle
            // and workspace checks answer for the whole page.
            for (let index = 0; index < 12; index += 1) {
                await createProject(app, cookie, `Extra project ${index}`)
            }

            counter.statements = 0
            const wide = await listFor()
            expect(wide).toHaveLength(16)
            expect(counter.statements).toBe(statementsForFour)
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('hides a retired project unless archived projects are requested', async () => {
        const { access, app, lifecycle, manualStore, opened } = await createFixture()
        try {
            const { cookie, userId } = await signUp(app, access, 'visibility-two@postdot.local')
            const kept = await createProject(app, cookie, 'Kept project')
            const retired = await createProject(app, cookie, 'Retired project')
            await archive(lifecycle, 'project', retired)

            expect(
                (
                    await listVisibleProjects({
                        access,
                        apiKeyProjectIds: undefined,
                        lifecycle,
                        manualStore,
                        userId,
                    })
                ).map(project => project.id)
            ).toEqual([kept])

            expect(
                (
                    await listVisibleProjects({
                        access,
                        apiKeyProjectIds: undefined,
                        includeArchived: true,
                        lifecycle,
                        manualStore,
                        userId,
                    })
                )
                    .map(project => project.id)
                    .sort()
            ).toEqual([kept, retired].sort())
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('hides every project of a retired workspace and keeps an API key scope narrow', async () => {
        const { app, access, lifecycle, manualStore, opened } = await createFixture()
        try {
            const { cookie, userId } = await signUp(app, access, 'visibility-three@postdot.local')
            const first = await createProject(app, cookie, 'First project')
            const second = await createProject(app, cookie, 'Second project')

            expect(
                (
                    await listVisibleProjects({
                        access,
                        apiKeyProjectIds: [second],
                        lifecycle,
                        manualStore,
                        userId,
                    })
                ).map(project => project.id)
            ).toEqual([second])

            const workspaceId = (await manualStore.getProject(first))?.workspaceId
            expect(workspaceId).toBeTruthy()
            const replacement = await app.handle(
                new Request(`${baseURL}/api/workspaces`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie },
                    body: JSON.stringify({ name: 'Replacement workspace' }),
                })
            )
            expect(replacement.status).toBe(201)
            const { workspace } = (await replacement.json()) as { workspace: { id: string } }
            await archive(lifecycle, 'workspace', workspaceId!, workspace.id)

            expect(
                await listVisibleProjects({
                    access,
                    apiKeyProjectIds: undefined,
                    lifecycle,
                    manualStore,
                    userId,
                })
            ).toEqual([])
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
