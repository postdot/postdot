import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createClientGroupsStore, createTaxonomyStore } from '@postdot/db'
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
        clientGroups: createClientGroupsStore(database, { now: () => now }),
        allowAdditionalSignups: true,
    })
    return { app, database }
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

interface ClientBody {
    client: { id: string; name: string; color: number | null }
}

async function createClient(
    app: ReturnType<typeof createApp>,
    cookie: string,
    workspaceId: string,
    name: string,
    color?: number
) {
    const response = await jsonRequest(app, `/api/workspaces/${workspaceId}/clients`, cookie, {
        method: 'POST',
        body: JSON.stringify({ name, ...(color === undefined ? {} : { color }) }),
    })
    expect(response.status).toBe(201)
    return ((await response.json()) as ClientBody).client
}

async function defaultWorkspaceId(app: ReturnType<typeof createApp>, cookie: string) {
    const response = await jsonRequest(app, '/api/workspaces', cookie)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { workspaces: { id: string }[] }
    const workspace = body.workspaces[0]
    if (!workspace) throw new Error('No workspace was listed for the owner')
    return workspace.id
}

describe('workspace clients API', () => {
    it('creates, renames, recolors and lists clients for workspace managers', async () => {
        const { app, database } = await createFixture()
        try {
            const cookie = await signUp(app, 'owner@postdot.local')
            const workspaceId = await defaultWorkspaceId(app, cookie)

            const created = await createClient(app, cookie, workspaceId, 'North Pier', 210)
            expect(created).toMatchObject({ name: 'North Pier', color: 210 })

            const duplicate = await jsonRequest(
                app,
                `/api/workspaces/${workspaceId}/clients`,
                cookie,
                { method: 'POST', body: JSON.stringify({ name: 'north pier' }) }
            )
            expect(duplicate.status).toBe(409)

            const renamed = await jsonRequest(
                app,
                `/api/workspaces/${workspaceId}/clients/${created.id}`,
                cookie,
                {
                    method: 'PATCH',
                    body: JSON.stringify({ name: 'North Pier Studio', color: null }),
                }
            )
            expect(renamed.status).toBe(200)
            const renamedBody = (await renamed.json()) as ClientBody
            expect(renamedBody.client).toMatchObject({
                name: 'North Pier Studio',
                color: null,
            })

            const listed = await jsonRequest(app, `/api/workspaces/${workspaceId}/clients`, cookie)
            expect(listed.status).toBe(200)
            const listBody = (await listed.json()) as { clients: ClientBody['client'][] }
            expect(listBody.clients.map(client => client.name)).toEqual(['North Pier Studio'])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('assigns a client to a project and clears it again', async () => {
        const { app, database } = await createFixture()
        try {
            const cookie = await signUp(app, 'owner@postdot.local')
            const workspaceId = await defaultWorkspaceId(app, cookie)
            const client = await createClient(app, cookie, workspaceId, 'Atelier Rue')

            const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
                method: 'POST',
                body: JSON.stringify({ name: 'Atelier Spring', clientId: client.id }),
            })
            expect(projectResponse.status).toBe(201)
            const project = (
                (await projectResponse.json()) as {
                    project: { id: string; clientId: string | null }
                }
            ).project
            expect(project.clientId).toBe(client.id)

            const cleared = await jsonRequest(app, `/api/projects/${project.id}/client`, cookie, {
                method: 'PATCH',
                body: JSON.stringify({ clientId: null }),
            })
            expect(cleared.status).toBe(200)
            const clearedBody = (await cleared.json()) as { clientId: string | null }
            expect(clearedBody.clientId).toBeNull()

            const reassigned = await jsonRequest(
                app,
                `/api/projects/${project.id}/client`,
                cookie,
                { method: 'PATCH', body: JSON.stringify({ clientId: client.id }) }
            )
            expect(reassigned.status).toBe(200)
            expect(((await reassigned.json()) as { clientId: string | null }).clientId).toBe(
                client.id
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('unassigns every project when its client is deleted', async () => {
        const { app, database } = await createFixture()
        try {
            const cookie = await signUp(app, 'owner@postdot.local')
            const workspaceId = await defaultWorkspaceId(app, cookie)
            const client = await createClient(app, cookie, workspaceId, 'Harbor Books')

            const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
                method: 'POST',
                body: JSON.stringify({ name: 'Harbor Spring', clientId: client.id }),
            })
            const project = (
                (await projectResponse.json()) as {
                    project: { id: string }
                }
            ).project

            const deleted = await jsonRequest(
                app,
                `/api/workspaces/${workspaceId}/clients/${client.id}`,
                cookie,
                { method: 'DELETE' }
            )
            expect(deleted.status).toBe(200)
            const deletedBody = (await deleted.json()) as { unassignedProjects: number }
            expect(deletedBody.unassignedProjects).toBe(1)

            const listed = await jsonRequest(app, '/api/projects', cookie)
            const projects = (
                (await listed.json()) as {
                    projects: { id: string; clientId: string | null }[]
                }
            ).projects
            expect(projects.find(candidate => candidate.id === project.id)?.clientId).toBeNull()

            const gone = await jsonRequest(app, `/api/workspaces/${workspaceId}/clients`, cookie)
            expect(((await gone.json()) as { clients: unknown[] }).clients).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps non-members out and refuses a client from another workspace', async () => {
        const { app, database } = await createFixture()
        try {
            const owner = await signUp(app, 'owner@postdot.local')
            const workspaceId = await defaultWorkspaceId(app, owner)
            const client = await createClient(app, owner, workspaceId, 'North Pier')

            // A second workspace this owner manages; a fresh signup is not a member of it.
            const secondResponse = await jsonRequest(app, '/api/workspaces', owner, {
                method: 'POST',
                body: JSON.stringify({ name: 'Second Studio' }),
            })
            expect(secondResponse.status).toBe(201)
            const secondWorkspaceId = (
                (await secondResponse.json()) as {
                    workspace: { id: string }
                }
            ).workspace.id
            const foreignClient = await createClient(app, owner, secondWorkspaceId, 'Elsewhere')
            const foreignProjectResponse = await jsonRequest(app, '/api/projects', owner, {
                method: 'POST',
                body: JSON.stringify({ name: 'Foreign Project', workspaceId: secondWorkspaceId }),
            })
            expect(foreignProjectResponse.status).toBe(201)
            const foreignProject = (
                (await foreignProjectResponse.json()) as {
                    project: { id: string }
                }
            ).project

            const outsider = await signUp(app, 'outsider@postdot.local')
            const outsiderList = await jsonRequest(
                app,
                `/api/workspaces/${secondWorkspaceId}/clients`,
                outsider
            )
            expect(outsiderList.status).toBe(403)

            const outsiderAssign = await jsonRequest(
                app,
                `/api/projects/${foreignProject.id}/client`,
                outsider,
                { method: 'PATCH', body: JSON.stringify({ clientId: foreignClient.id }) }
            )
            // The project access guard answers before the route: an unknown project.
            expect(outsiderAssign.status).toBe(404)

            const projectResponse = await jsonRequest(app, '/api/projects', owner, {
                method: 'POST',
                body: JSON.stringify({ name: 'Owner Project' }),
            })
            const project = ((await projectResponse.json()) as { project: { id: string } }).project

            const crossWorkspace = await jsonRequest(
                app,
                `/api/projects/${project.id}/client`,
                owner,
                { method: 'PATCH', body: JSON.stringify({ clientId: foreignClient.id }) }
            )
            expect(crossWorkspace.status).toBe(404)

            const ownClient = await jsonRequest(app, `/api/projects/${project.id}/client`, owner, {
                method: 'PATCH',
                body: JSON.stringify({ clientId: client.id }),
            })
            expect(ownClient.status).toBe(200)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
