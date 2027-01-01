import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createAccessStore, createMediaAssetStore, createManualStore } from '@postdot/db'
import { closeTestDatabase, countingDatabaseHandle, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import type { SearchResponse } from './search-routes'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(9)

async function createFixture() {
    const database = (await openTestDatabase()).database
    const { counter, handle } = countingDatabaseHandle(database)
    const mediaRoot = mkdtempSync(join(tmpdir(), 'search-383-media-'))
    const media = createMediaAssetStore(
        handle,
        createLocalMediaStore({
            storeId: 'search-383-local',
            rootDirectory: mediaRoot,
            maxObjectBytes: 10_000_000,
        })
    )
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
    const access = createAccessStore(handle, { now: () => now })
    const auth = createAuth(handle, { baseURL, secret, access, allowAdditionalSignups: 'members' })
    const app = createApp({
        auth,
        access,
        database: handle,
        publisher,
        media,
        manualStore: { now: () => now },
    })
    return { access, app, counter, database, mediaRoot }
}

async function signUp(
    app: ReturnType<typeof createApp>,
    email: string,
    name = 'Access 309 Fixture'
) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name,
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0]
    expect(response.status).toBe(200)
    return cookie ?? ''
}

async function sessionRequest(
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

describe('global dashboard search', () => {
    it('searches each post once, respects scope and live access, and treats wildcards literally', async () => {
        const { access, app, database, mediaRoot } = await createFixture()
        try {
            const ownerCookie = await signUp(app, 'search-owner@postdot.local')
            const readerCookie = await signUp(app, 'search-reader@postdot.local')
            const ownerId = (await database.sql
                .statement<{ id: string }, []>(
                    'select id from "user" where email = \'search-owner@postdot.local\''
                )
                .get())!.id
            const readerId = (await database.sql
                .statement<{ id: string }, []>(
                    'select id from "user" where email = \'search-reader@postdot.local\''
                )
                .get())!.id
            const store = createManualStore(database)
            const projectResponse = await sessionRequest(app, '/api/projects', ownerCookie, {
                method: 'POST',
                body: JSON.stringify({ name: 'Needle project' }),
            })
            expect(projectResponse.status).toBe(201)
            const { project } = (await projectResponse.json()) as { project: { id: string } }
            const channel = (await store.createChannel({
                projectId: project.id,
                subjectId: ownerId,
                name: 'Needle channel',
            }))!
            const post = (await store.createPost({
                projectId: project.id,
                subjectId: ownerId,
                title: 'Needle post',
                sourceContent: {
                    headline: 'Different headline',
                    body: { text: 'A literal 100%_needle source', format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel.id }, { channelId: channel.id }],
            }))!
            const search = async (cookie: string, query: string, projectId?: string) => {
                const response = await sessionRequest(
                    app,
                    `/api/search?q=${encodeURIComponent(query)}${projectId === undefined ? '' : `&projectId=${projectId}`}`,
                    cookie
                )
                expect(response.status).toBe(200)
                return (
                    (await response.json()) as {
                        results: Array<{ kind: string; id: string; projectId: string }>
                    }
                ).results
            }
            const actor = (await database.sql
                .statement<{ id: string }, string[]>(
                    'select id from actors where project_id = ? limit 1'
                )
                .get(project.id))!
            for (const [id, state, archivedAt] of [
                ['search-media', 'ready', null],
                ['search-pending', 'reserved', null],
                ['search-archived', 'ready', now],
            ] as const) {
                await database.sql
                    .statement(`insert into media_assets
                    (id, project_id, original_filename, default_accessibility_text, state,
                    archived_at, created_by_actor_id, created_at, updated_at)
                    values (?, ?, 'Needle-photo.png', 'A mountain landscape', ?, ?, ?, ?, ?)`)
                    .run(id, project.id, state, archivedAt, actor.id, now, now)
            }
            expect((await search(ownerCookie, 'mountain')).map(result => result.id)).toEqual([
                'search-media',
            ])
            const results = await search(ownerCookie, 'NEEDLE')
            expect(results.map(result => result.kind)).toEqual([
                'project',
                'channel',
                'post',
                'media',
            ])
            expect(results.filter(result => result.id === post.post.id)).toHaveLength(1)
            expect((await search(ownerCookie, '%_')).map(result => result.kind)).toEqual(['post'])
            expect(await search(ownerCookie, 'Needle', 'inaccessible-project')).toEqual([])
            expect(await search(readerCookie, 'Needle')).toEqual([])
            expect(
                await access.grantProjectUserAccess({
                    projectId: project.id,
                    userId: readerId,
                    role: 'viewer',
                })
            ).not.toBeNull()
            expect(await search(readerCookie, 'Needle', project.id)).toHaveLength(4)
            expect(await access.removeProjectUserAccess(project.id, readerId)).toBe(true)
            expect(await search(readerCookie, 'Needle')).toEqual([])
            expect((await sessionRequest(app, '/api/search?q=x', ownerCookie)).status).toBe(422)
            expect((await app.handle(new Request(`${baseURL}/api/search?q=Needle`))).status).toBe(
                401
            )
            for (let index = 0; index < 12; index++)
                await store.createChannel({
                    projectId: project.id,
                    subjectId: ownerId,
                    name: `Needle bounded ${index}`,
                })
            expect(
                (await search(ownerCookie, 'Needle')).filter(result => result.kind === 'channel')
            ).toHaveLength(10)
        } finally {
            await closeTestDatabase(database)
            rmSync(mediaRoot, { recursive: true, force: true })
        }
    })

    it('finds only People rows visible with the current role and project scope', async () => {
        const { access, app, database, mediaRoot } = await createFixture()
        try {
            const ownerEmail = 'roster-owner@postdot.local'
            const memberEmail = 'roster-member@postdot.local'
            const owner = await signUp(app, ownerEmail, 'Roster Owner')
            const member = await signUp(app, memberEmail, 'Roster Member')
            const outsider = await signUp(app, 'outside@postdot.local')
            const post = async <T>(path: string, body: unknown) => {
                const response = await sessionRequest(app, path, owner, {
                    method: 'POST',
                    body: JSON.stringify(body),
                })
                expect(response.status).toBe(201)
                return (await response.json()) as T
            }
            const { workspace } = await post<{ workspace: { id: string } }>('/api/workspaces', {
                name: 'Editorial workspace',
            })
            const outsideWorkspaceResponse = await sessionRequest(
                app,
                '/api/workspaces',
                outsider,
                {
                    method: 'POST',
                    body: JSON.stringify({ name: 'Other workspace' }),
                }
            )
            expect(outsideWorkspaceResponse.status).toBe(201)
            const { project } = await post<{ project: { id: string } }>('/api/projects', {
                name: 'Editorial project',
                workspaceId: workspace.id,
            })
            const workspacePath = `/api/workspaces/${workspace.id}`
            const workspaceInvitations = `${workspacePath}/invitations`
            const projectInvitations = `/api/projects/${project.id}/invitations`
            const invite = (path: string, email: string, role?: string) =>
                post<{ invitation: { id: string } }>(path, { email, role })
            const accepted = await invite(workspaceInvitations, memberEmail)
            expect(
                (
                    await sessionRequest(
                        app,
                        `${workspaceInvitations}/${accepted.invitation.id}/accept`,
                        member,
                        {
                            method: 'POST',
                        }
                    )
                ).status
            ).toBe(200)
            const memberId = (await database.sql
                .statement<{ id: string }, [string]>('select id from "user" where email = ?')
                .get(memberEmail))!.id

            const projectEmail = 'roster-project-invite@postdot.local'
            const workspaceEmail = 'roster-workspace-invite@postdot.local'
            const projectInvite = await invite(projectInvitations, projectEmail, 'viewer')
            const workspaceInvite = await invite(workspaceInvitations, workspaceEmail)
            const canceled = await invite(workspaceInvitations, 'roster-canceled@postdot.local')
            expect(
                (
                    await sessionRequest(
                        app,
                        `${workspaceInvitations}/${canceled.invitation.id}`,
                        owner,
                        {
                            method: 'DELETE',
                        }
                    )
                ).status
            ).toBe(200)

            const people = async (
                principal: { cookie: string } | { token: string },
                query: string,
                scope?: string
            ) => {
                const params = new URLSearchParams({ q: query })
                if (scope !== undefined) params.set('projectId', scope)
                const headers = new Headers()
                if ('cookie' in principal) headers.set('cookie', principal.cookie)
                else headers.set('authorization', `Bearer ${principal.token}`)
                const response = await app.handle(
                    new Request(`${baseURL}/api/search?${params}`, { headers })
                )
                expect(response.status).toBe(200)
                return ((await response.json()) as SearchResponse).results.filter(
                    result => result.kind === 'person'
                )
            }
            const inEditorialScope = (result: Awaited<ReturnType<typeof people>>[number]) =>
                result.scopeId === project.id || result.scopeId === workspace.id
            const ownerResults = (await people({ cookie: owner }, 'rOsTeR')).filter(
                inEditorialScope
            )
            expect(ownerResults).toHaveLength(5)
            expect(ownerResults).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        entry: 'member',
                        scope: 'project',
                        scopeId: project.id,
                        title: 'Roster Owner',
                        description: ownerEmail,
                    }),
                    expect.objectContaining({
                        entry: 'member',
                        scope: 'workspace',
                        scopeId: workspace.id,
                        title: 'Roster Member',
                        description: memberEmail,
                    }),
                    expect.objectContaining({
                        entry: 'invitation',
                        scope: 'project',
                        scopeId: project.id,
                        title: projectEmail,
                        id: projectInvite.invitation.id,
                    }),
                    expect.objectContaining({
                        entry: 'invitation',
                        scope: 'workspace',
                        scopeId: workspace.id,
                        title: workspaceEmail,
                        id: workspaceInvite.invitation.id,
                    }),
                ])
            )
            const byProject = await people({ cookie: owner }, 'roster', project.id)
            expect(byProject.map(result => result.scope)).toEqual(['project', 'project'])
            expect((await people({ cookie: outsider }, 'roster')).filter(inEditorialScope)).toEqual(
                []
            )
            expect(await people({ cookie: outsider }, 'roster', project.id)).toEqual([])
            expect((await people({ cookie: member }, ownerEmail)).filter(inEditorialScope)).toEqual(
                []
            )

            expect(
                await access.grantProjectUserAccess({
                    projectId: project.id,
                    userId: memberId,
                    role: 'viewer',
                })
            ).not.toBeNull()
            const memberResults = (await people({ cookie: member }, 'roster')).filter(
                inEditorialScope
            )
            expect(memberResults.map(({ entry, scope }) => [entry, scope])).toEqual([
                ['member', 'project'],
                ['member', 'project'],
            ])
            expect(await people({ cookie: member }, projectEmail)).toEqual([])
            expect(await people({ cookie: member }, workspaceEmail)).toEqual([])
            expect(await access.removeProjectUserAccess(project.id, memberId)).toBe(true)
            expect((await people({ cookie: member }, 'roster')).filter(inEditorialScope)).toEqual(
                []
            )

            const { token } = await post<{ token: string }>('/api/api-keys', {
                name: 'Project reader',
                projectIds: [project.id],
                actionAccess: ['project:read'],
            })
            expect(
                (await people({ token }, 'roster')).map(({ entry, scope }) => [entry, scope])
            ).toEqual([['member', 'project']])
            const unrestricted = await post<{ token: string }>('/api/api-keys', {
                name: 'Installation reader',
                projectIds: null,
                actionAccess: ['project:read'],
            })
            expect((await people(unrestricted, 'roster')).filter(inEditorialScope)).toHaveLength(3)
            expect(await people(unrestricted, '-invite@')).toEqual([])

            for (let index = 0; index < 12; index += 1) {
                await invite(workspaceInvitations, `bounded-${index}@postdot.local`)
            }
            const bounded = await people({ cookie: owner }, 'bounded-')
            expect(bounded).toHaveLength(10)
            expect(await people({ cookie: owner }, 'bounded-')).toEqual(bounded)
        } finally {
            await closeTestDatabase(database)
            rmSync(mediaRoot, { recursive: true, force: true })
        }
    })

    it('keeps search statement count flat as projects are added', async () => {
        const { app, access, counter, database, mediaRoot } = await createFixture()
        try {
            const ownerCookie = await signUp(app, 'flat-owner@postdot.local', 'Flat Owner')
            const workspace = await access.getDefaultWorkspace()
            if (workspace === null) throw new Error('The default workspace was not created')
            const ownerRow = await database.sql
                .statement<{ id: string }, [string]>('select id from "user" where email = ?1')
                .get('flat-owner@postdot.local')
            if (ownerRow === null) throw new Error('Owner user was not created')
            const manualStore = createManualStore(database, { now: () => now })

            await manualStore.createProject({
                name: 'Flat Project 0',
                subjectId: ownerRow.id,
                displayName: 'Flat Owner',
                workspaceId: workspace.id,
            })

            counter.statements = 0
            const first = await sessionRequest(app, '/api/search?q=harbor', ownerCookie)
            expect(first.status).toBe(200)
            const oneProjectStatements = counter.statements

            for (let index = 1; index < 6; index += 1) {
                await manualStore.createProject({
                    name: `Flat Project ${index}`,
                    subjectId: ownerRow.id,
                    displayName: 'Flat Owner',
                    workspaceId: workspace.id,
                })
            }

            counter.statements = 0
            const many = await sessionRequest(app, '/api/search?q=harbor', ownerCookie)
            expect(many.status).toBe(200)
            expect(counter.statements).toBe(oneProjectStatements)
        } finally {
            await closeTestDatabase(database)
            rmSync(mediaRoot, { recursive: true, force: true })
        }
    })
})
