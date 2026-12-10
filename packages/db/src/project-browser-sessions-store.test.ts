import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createLocalMediaStore } from '@postdot/media'

import type { DatabaseHandle } from './client'
import { createSecretCipher } from './encrypted-secret-crypto'
import { createManualStore } from './manual-store'
import { createProjectBrowserSessionsStore } from './project-browser-sessions-store'
import { createResourceLifecycleStore } from './resource-lifecycle-store'
import { runPortableMigrations } from './sql/migrator'
import { testEngines } from './sql/test-engines'
import { seedTestWorkspace } from './testing'

const encryptionKey = new Uint8Array(32).fill(17)

function sessionsStore(database: DatabaseHandle) {
    return createProjectBrowserSessionsStore(
        database,
        createSecretCipher({
            keyId: 'v1',
            key: encryptionKey,
            domain: 'postdot.project-browser-session',
        })
    )
}

async function createProject(database: DatabaseHandle, name: string, subjectId: string) {
    const manual = createManualStore(database)
    const { project } = await manual.createProject({
        workspaceId: await seedTestWorkspace(database),
        name,
        subjectId,
        displayName: subjectId,
    })
    return project
}

for (const engine of testEngines) {
    describe(`project browser sessions on ${engine.name}`, () => {
        test('two projects hold two different sign-ins that never share an archive or key', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await database.sql
                    .statement(
                        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                         values ('person', 'Person', 'person@postdot.test', 1, 100, 100)`
                    )
                    .run()
                const projectA = await createProject(database, 'Autumn', 'person')
                const projectB = await createProject(database, 'Winter', 'person')
                const store = sessionsStore(database)

                const first = await store.ensure(projectA.id, 'default')
                const second = await store.ensure(projectB.id, 'default')
                expect(first.created).toBe(true)
                expect(second.created).toBe(true)
                expect(second.session.archiveId).not.toBe(first.session.archiveId)
                expect(second.session.profileKey).not.toBe(first.session.profileKey)

                // The same session name in one project is stable; the other
                // project cannot read it back under any name.
                const again = await store.ensure(projectA.id, 'default')
                expect(again.created).toBe(false)
                expect(again.session.archiveId).toBe(first.session.archiveId)
                expect(await store.read(projectB.id, 'default')).toMatchObject({
                    archiveId: second.session.archiveId,
                })
                expect(await store.list(projectA.id)).toEqual([
                    expect.objectContaining({ name: 'default' }),
                ])
                expect(await store.read(projectA.id, 'my-blog')).toBeNull()
            } finally {
                await close()
            }
        })

        test('sign-out destroys the session row, queues the archive purge, and audits both events', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await database.sql
                    .statement(
                        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                         values ('person', 'Person', 'person@postdot.test', 1, 100, 100)`
                    )
                    .run()
                const project = await createProject(database, 'Autumn', 'person')
                const store = sessionsStore(database)
                const { session } = await store.ensure(project.id, 'default')
                await store.auditSessionOpened({
                    projectId: project.id,
                    actorUserId: 'person',
                    name: 'default',
                    archiveId: session.archiveId,
                })

                const removed = await store.deleteAndEnqueuePurge(
                    project.id,
                    'default',
                    'sign_out',
                    'person'
                )
                expect(removed).toEqual({ archiveId: session.archiveId })
                expect(await store.read(project.id, 'default')).toBeNull()
                expect(await store.pendingPurgesForProject(project.id)).toBe(1)
                expect(await store.pendingPurges()).toEqual([
                    expect.objectContaining({
                        archiveId: session.archiveId,
                        projectId: project.id,
                        name: 'default',
                        actorUserId: 'person',
                        cause: 'sign_out',
                        attempts: 0,
                    }),
                ])

                await store.auditSessionCleared({
                    projectId: project.id,
                    actorUserId: 'person',
                    name: 'default',
                    archiveId: session.archiveId,
                    reason: 'sign_out',
                })
                await store.auditArchivePurged({
                    projectId: project.id,
                    actorUserId: 'person',
                    archiveId: session.archiveId,
                    cause: 'sign_out',
                })
                await store.removePurge(session.archiveId)
                expect(await store.pendingPurgesForProject(project.id)).toBe(0)

                const actions = (
                    await database.sql
                        .statement<{ readonly action: string }, [string]>(
                            'select action from audit_events where project_id = ?1 order by created_at, action'
                        )
                        .all(project.id)
                ).map(row => row.action)
                expect(actions).toContain('browser.session.opened')
                expect(actions).toContain('browser.session.cleared')
                expect(actions).toContain('browser.archive.purged')
            } finally {
                await close()
            }
        })

        test('at most two named sessions per project', async () => {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database)
                await database.sql
                    .statement(
                        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                         values ('person', 'Person', 'person@postdot.test', 1, 100, 100)`
                    )
                    .run()
                const project = await createProject(database, 'Autumn', 'person')
                const store = sessionsStore(database)
                await store.ensure(project.id, 'default')
                await store.ensure(project.id, 'my-blog')
                await store.ensure(project.id, 'shop')
                await expect(store.ensure(project.id, 'third')).rejects.toThrow(
                    /two named browser sessions/
                )
                // The default session is never counted against the cap.
                const again = await store.ensure(project.id, 'default')
                expect(again.created).toBe(false)
            } finally {
                await close()
            }
        })

        test('a terminally failed purge no longer blocks project deletion', async () => {
            const { database, close } = await engine.open()
            const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-terminal-'))
            try {
                await runPortableMigrations(database)
                await database.sql
                    .statement(
                        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                         values ('operator', 'Operator', 'operator@postdot.test', 1, 100, 100)`
                    )
                    .run()
                const project = await createProject(database, 'Disposable', 'operator')
                const store = sessionsStore(database)
                const { session } = await store.ensure(project.id, 'default')
                await store.deleteAndEnqueuePurge(project.id, 'default', 'sign_out', 'operator')
                // The sidecar is absent: the job caps attempts and records
                // the failure instead of retrying forever.
                await store.failPurge(session.archiveId, 'The browser is unavailable')
                expect(await store.pendingPurges()).toEqual([])
                expect(await store.pendingPurgesForProject(project.id)).toBe(0)

                const lifecycle = createResourceLifecycleStore(database)
                const impact = (await lifecycle.impact('project', project.id))!
                expect(impact.cleanupPending).toBe(0)
                await lifecycle.mutate({
                    kind: 'project',
                    id: project.id,
                    action: 'delete',
                    actorId: 'operator',
                    fingerprint: impact.fingerprint,
                    confirmName: project.name,
                    authorize: async () => true,
                })
                const storage = createLocalMediaStore({
                    rootDirectory: join(directory, 'media'),
                    storeId: 'test-store',
                    maxObjectBytes: 2_000_000,
                })
                await lifecycle.reconcile(storage)
                expect(await lifecycle.state('project', project.id)).toBe('deleted')
            } finally {
                await close()
                await rm(directory, { recursive: true, force: true })
            }
        })

        test('project deletion queues the archive purge and holds the project row until it drains', async () => {
            const { database, close } = await engine.open()
            const directory = await mkdtemp(join(tmpdir(), 'postdot-browser-lifecycle-'))
            try {
                await runPortableMigrations(database)
                await database.sql
                    .statement(
                        `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                         values ('operator', 'Operator', 'operator@postdot.test', 1, 100, 100)`
                    )
                    .run()
                const project = await createProject(database, 'Disposable', 'operator')
                const store = sessionsStore(database)
                const { session } = await store.ensure(project.id, 'default')

                const lifecycle = createResourceLifecycleStore(database)
                const impact = (await lifecycle.impact('project', project.id))!
                const removing = await lifecycle.mutate({
                    kind: 'project',
                    id: project.id,
                    action: 'delete',
                    actorId: 'operator',
                    fingerprint: impact.fingerprint,
                    confirmName: project.name,
                    authorize: async () => true,
                })
                // The purge is queued, so deletion is interrupted safely: the
                // project row and its lifecycle receipt survive for the retry.
                expect(removing.state).toBe('deleting')
                expect(await store.read(project.id, 'default')).toBeNull()
                expect(await store.pendingPurgesForProject(project.id)).toBe(1)
                const projectRow = await database.sql
                    .statement<{ readonly id: string }, [string]>(
                        'select id from projects where id = ?1'
                    )
                    .get(project.id)
                expect(projectRow).not.toBeNull()

                await store.removePurge(session.archiveId)
                const storage = createLocalMediaStore({
                    rootDirectory: join(directory, 'media'),
                    storeId: 'test-store',
                    maxObjectBytes: 2_000_000,
                })
                await lifecycle.reconcile(storage)
                expect(await lifecycle.state('project', project.id)).toBe('deleted')
                const gone = await database.sql
                    .statement<{ readonly id: string }, [string]>(
                        'select id from projects where id = ?1'
                    )
                    .get(project.id)
                expect(gone).toBeNull()
            } finally {
                await close()
                await rm(directory, { recursive: true, force: true })
            }
        })
    })
}
