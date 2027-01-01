import { describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import type { AccessStore, DatabaseHandle } from '@postdot/db'
import { createAccessStore, createManualStore, createResourceLifecycleStore } from '@postdot/db'
import { closeTestDatabase, countingDatabaseHandle, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { listVisibleProjects } from './visible-projects'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(9)

async function createFixture() {
    const opened = await openTestDatabase()
    const { counter, handle } = countingDatabaseHandle(opened.database)
    const access = createAccessStore(handle, { now: () => now })
    const manualStore = createManualStore(handle, { now: () => now })
    const lifecycle = createResourceLifecycleStore(handle)
    const auth = createAuth(handle, {
        baseURL,
        secret,
        access,
        isOpenSignupAllowed: () => true,
        allowAdditionalSignups: 'members',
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
        allowAdditionalSignups: 'members',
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

/** Test fixture: the workspace role a user holds, as Better Auth stores it. */
async function setWorkspaceRole(
    database: DatabaseHandle,
    workspaceId: string,
    userId: string,
    role: 'owner' | 'admin' | 'member'
) {
    await database.sql
        .statement(
            `update member
             set role = ?
             where user_id = ?
               and organization_id = (select organization_id from workspaces where id = ?)`
        )
        .run(role, userId, workspaceId)
}

/** Test fixture: join one of the workspace's default teams, returning its id. */
async function joinWorkspaceTeam(
    database: DatabaseHandle,
    workspaceId: string,
    team: 'viewers',
    userId: string
): Promise<string> {
    const teamId = `postdot-workspace-team:${workspaceId}:${team}`
    await database.sql
        .statement(
            `insert into team_member (id, team_id, user_id, membership_key, created_at)
             values (?1, ?2, ?3, ?1, 1) on conflict (team_id, user_id) do nothing`
        )
        .run(`postdot-team-member:${teamId}:${userId}`, teamId, userId)
    return teamId
}

/** Records each workspace management check a visibility pass performs. */
function countManagementChecks(access: AccessStore) {
    const calls: string[] = []
    const counted: AccessStore = {
        ...access,
        async canManageWorkspace(workspaceId: string, userId: string) {
            calls.push(workspaceId)
            return access.canManageWorkspace(workspaceId, userId)
        },
    }
    return { calls, counted }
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
        const { access, app, counter, lifecycle, manualStore, opened } = await createFixture()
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

            // Asking for archived projects applies no state filter, so the two
            // lifecycle reads are skipped instead of paying two round trips.
            counter.statements = 0
            const withArchived = await listVisibleProjects({
                access,
                apiKeyProjectIds: undefined,
                includeArchived: true,
                lifecycle,
                manualStore,
                userId,
            })
            const archivedStatements = counter.statements
            expect(withArchived).toHaveLength(2)

            counter.statements = 0
            const withoutArchived = await listVisibleProjects({
                access,
                apiKeyProjectIds: undefined,
                lifecycle,
                manualStore,
                userId,
            })
            expect(withoutArchived).toHaveLength(1)
            expect(counter.statements).toBe(archivedStatements + 2)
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

    it('shows a workspace administrator the whole workspace, which they can open', async () => {
        const { access, app, lifecycle, manualStore, opened } = await createFixture()
        try {
            const owner = await signUp(app, access, 'visibility-manager-owner@postdot.local')
            const manager = await signUp(app, access, 'visibility-manager@postdot.local')
            const projects: string[] = []
            for (const name of ['Managed one', 'Managed two', 'Managed three']) {
                projects.push(await createProject(app, owner.cookie, name))
            }
            const workspaceId = (await manualStore.getProject(projects[0]!))?.workspaceId
            expect(workspaceId).toBeTruthy()
            await setWorkspaceRole(opened.database, workspaceId!, manager.userId, 'admin')

            // The administrator holds no project grant: the workspace opens its projects, and
            // what the list shows can be opened (#854).
            expect(await access.getProjectMembership(projects[0]!, manager.userId)).toMatchObject({
                role: 'owner',
            })
            expect(await access.canManageWorkspace(workspaceId!, manager.userId)).toBe(true)

            const { calls, counted } = countManagementChecks(access)
            const listFor = () =>
                listVisibleProjects({
                    access: counted,
                    apiKeyProjectIds: undefined,
                    lifecycle,
                    manualStore,
                    userId: manager.userId,
                })

            expect((await listFor()).map(project => project.id).sort()).toEqual(
                [...projects].sort()
            )
            expect(calls).toEqual([])

            // A fourth project in the same workspace asks nothing more.
            projects.push(await createProject(app, owner.cookie, 'Managed four'))
            calls.length = 0
            expect((await listFor()).map(project => project.id).sort()).toEqual(
                [...projects].sort()
            )
            expect(calls).toEqual([])

            // A plain member of the same workspace sees none of them.
            await setWorkspaceRole(opened.database, workspaceId!, manager.userId, 'member')
            calls.length = 0
            expect(await listFor()).toEqual([])
            expect(calls).toEqual([])
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('shows a project to the team grant its members hold', async () => {
        const { access, app, lifecycle, manualStore, opened } = await createFixture()
        try {
            const owner = await signUp(app, access, 'visibility-team-owner@postdot.local')
            const teammate = await signUp(app, access, 'visibility-team-member@postdot.local')
            const project = await createProject(app, owner.cookie, 'Shared with a team')
            const workspaceId = (await manualStore.getProject(project))?.workspaceId
            expect(workspaceId).toBeTruthy()
            // A plain workspace member, not a manager: only a project grant can show it.
            await setWorkspaceRole(opened.database, workspaceId!, teammate.userId, 'member')

            const listFor = () =>
                listVisibleProjects({
                    access,
                    apiKeyProjectIds: undefined,
                    lifecycle,
                    manualStore,
                    userId: teammate.userId,
                })
            expect(await listFor()).toEqual([])

            const teamId = await joinWorkspaceTeam(
                opened.database,
                workspaceId!,
                'viewers',
                teammate.userId
            )
            expect(
                await access.grantProjectTeamAccess({ projectId: project, teamId, role: 'viewer' })
            ).toMatchObject({ role: 'viewer' })

            expect(
                (await access.listProjectMembershipsForUser(teammate.userId)).map(
                    membership => membership.projectId
                )
            ).toEqual([project])
            expect((await listFor()).map(project => project.id)).toEqual([project])
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('shows nothing to a workspace member who holds no project grant', async () => {
        const { access, app, lifecycle, manualStore, opened } = await createFixture()
        try {
            const owner = await signUp(app, access, 'visibility-outsider-owner@postdot.local')
            const outsider = await signUp(app, access, 'visibility-outsider@postdot.local')
            const project = await createProject(app, owner.cookie, 'Owner only')
            const workspaceId = (await manualStore.getProject(project))?.workspaceId
            expect(workspaceId).toBeTruthy()
            await setWorkspaceRole(opened.database, workspaceId!, outsider.userId, 'member')

            const listFor = (userId: string) =>
                listVisibleProjects({
                    access,
                    apiKeyProjectIds: undefined,
                    lifecycle,
                    manualStore,
                    userId,
                })

            // The owner sees the project, the plain member sees none of it.
            expect((await listFor(owner.userId)).map(item => item.id)).toEqual([project])
            expect(await access.getProjectMembership(project, outsider.userId)).toBeNull()
            expect(await listFor(outsider.userId)).toEqual([])
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
