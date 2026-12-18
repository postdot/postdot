import { expect, it } from 'bun:test'

import { createDatabase, closeDatabase } from './client'
import { createManualStore } from './manual-store'
import { runMigrations } from './migrations'
import { createResourceLifecycleStore } from './resource-lifecycle-store'
import { countingDatabaseHandle, seedTestWorkspace } from './testing'

it('archives and restores a project, then deletes its SQL data while retaining a receipt', async () => {
    const db = createDatabase(':memory:')
    try {
        await runMigrations(db)
        const manual = createManualStore(db)
        const { project } = await manual.createProject({
            workspaceId: await seedTestWorkspace(db),
            name: 'Disposable',
            subjectId: 'operator',
            displayName: 'Operator',
        })
        const lifecycle = createResourceLifecycleStore(db)
        const original = (await lifecycle.impact('project', project.id))!
        const archive = await lifecycle.mutate({
            kind: 'project',
            id: project.id,
            action: 'archive',
            actorId: 'operator',
            fingerprint: original.fingerprint,
            authorize: async () => true,
        })
        expect(archive.state).toBe('archived')
        expect(await manual.listProjects('operator')).toHaveLength(1)
        const restored = await lifecycle.mutate({
            kind: 'project',
            id: project.id,
            action: 'restore',
            actorId: 'operator',
            fingerprint: archive.fingerprint,
            authorize: async () => true,
        })
        expect(restored.state).toBe('active')
        await expect(
            lifecycle.mutate({
                kind: 'project',
                id: project.id,
                action: 'delete',
                actorId: 'operator',
                fingerprint: original.fingerprint,
                confirmName: project.name,
                authorize: async () => true,
            })
        ).rejects.toThrow('Resource changed')
        const removed = await lifecycle.mutate({
            kind: 'project',
            id: project.id,
            action: 'delete',
            actorId: 'operator',
            fingerprint: restored.fingerprint,
            confirmName: project.name,
            authorize: async () => true,
        })
        expect(removed.state).toBe('deleted')
        expect(await manual.listProjects('operator')).toHaveLength(0)
    } finally {
        closeDatabase(db)
    }
})

it('cancels scheduled work explicitly and restores without rescheduling', async () => {
    const db = createDatabase(':memory:')
    try {
        await runMigrations(db)
        const manual = createManualStore(db)
        const { project } = await manual.createProject({
            workspaceId: await seedTestWorkspace(db),
            name: 'Scheduled',
            subjectId: 'operator',
            displayName: 'Operator',
        })
        const channel = (await manual.createChannel({
            projectId: project.id,
            subjectId: 'operator',
            name: 'Manual',
        }))!
        await manual.createPost({
            projectId: project.id,
            subjectId: 'operator',
            sourceContent: { body: { format: 'plain_text', text: 'Preserved content' }, media: [] },
            publications: [{ channelId: channel.id, scheduledAt: Date.now() + 60_000 }],
        })
        const lifecycle = createResourceLifecycleStore(db)
        const before = (await lifecycle.impact('project', project.id))!
        expect(before.pending).toBe(1)
        await expect(
            lifecycle.mutate({
                kind: 'project',
                id: project.id,
                action: 'archive',
                actorId: 'operator',
                fingerprint: before.fingerprint,
                authorize: async () => true,
            })
        ).rejects.toThrow('Confirm cancellation')
        expect(await lifecycle.state('project', project.id)).toBe('active')
        const archived = await lifecycle.mutate({
            kind: 'project',
            id: project.id,
            action: 'archive',
            actorId: 'operator',
            fingerprint: before.fingerprint,
            cancelPending: true,
            authorize: async () => true,
        })
        expect(archived.state).toBe('archived')
        expect(db.$client.query('select state from publications').get()).toEqual({
            state: 'cancelled',
        })
        await expect(
            manual.createPost({
                projectId: project.id,
                subjectId: 'operator',
                sourceContent: { body: { format: 'plain_text', text: 'Rejected' }, media: [] },
                publications: [],
            })
        ).rejects.toThrow()
        await lifecycle.mutate({
            kind: 'project',
            id: project.id,
            action: 'restore',
            actorId: 'operator',
            fingerprint: archived.fingerprint,
            authorize: async () => true,
        })
        expect(db.$client.query('select state from publications').get()).toEqual({
            state: 'cancelled',
        })
        expect(db.$client.query('select count(*) as n from posts').get()).toEqual({ n: 1 })
    } finally {
        closeDatabase(db)
    }
})

it('waits for an admitted request and retries failed object deletion after restart without losing ownership', async () => {
    const { createMediaAssetStore } = await import('./media-asset-store')
    const { createLocalMediaStore } = await import('@postdot/media')
    const { mkdtemp, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const root = await mkdtemp(join(tmpdir(), 'postdot-resource-cleanup-'))
    let db = createDatabase(join(root, 'instance.sqlite'))
    try {
        await runMigrations(db)
        const manual = createManualStore(db)
        const { project } = await manual.createProject({
            workspaceId: await seedTestWorkspace(db),
            name: 'With media',
            subjectId: 'operator',
            displayName: 'Operator',
        })
        const lifecycle = createResourceLifecycleStore(db)
        const storage = createLocalMediaStore({
            rootDirectory: root,
            storeId: 'owned-store',
            maxObjectBytes: 1024 * 1024,
        })
        const media = createMediaAssetStore(db, lifecycle.wrapMedia(storage))
        const reservation = (await media.reserveUpload({
            projectId: project.id,
            subjectId: 'operator',
            originalFilename: 'owned.txt',
        }))!
        await storage.put(reservation.representation.objectKey, new Blob(['owned bytes']).stream())
        const release = lifecycle.beginRequest(project.id)
        const impact = (await lifecycle.impact('project', project.id))!
        const result = await lifecycle.mutate({
            kind: 'project',
            id: project.id,
            action: 'delete',
            actorId: 'operator',
            fingerprint: impact.fingerprint,
            confirmName: project.name,
            authorize: async () => true,
        })
        expect(result.state).toBe('deleting')
        expect(await manual.listProjects('operator')).toHaveLength(1)
        release()
        let attempts = 0
        const failing = {
            storeId: storage.storeId,
            maxObjectBytes: storage.maxObjectBytes,
            put: storage.put.bind(storage),
            open: storage.open.bind(storage),
            stat: storage.stat.bind(storage),
            async delete() {
                attempts++
                throw new Error('Synthetic storage outage')
            },
        }
        await lifecycle.reconcile(failing)
        expect(attempts).toBe(1)
        expect(await manual.listProjects('operator')).toHaveLength(0)
        expect(await lifecycle.state('project', project.id)).toBe('deleting')
        expect(
            db.$client.query('select count(*) as n from resource_cleanup_objects').get()
        ).toEqual({ n: 1 })
        expect(await storage.stat(reservation.representation.objectKey)).not.toBeNull()
        closeDatabase(db)
        db = createDatabase(join(root, 'instance.sqlite'))
        await runMigrations(db)
        const restarted = createResourceLifecycleStore(db)
        await restarted.reconcile({ ...failing, storeId: 'different-store' })
        expect(
            db.$client.query('select count(*) as n from resource_cleanup_objects').get()
        ).toEqual({ n: 1 })
        db.$client
            .query(
                'insert into media_backup_fences (id,owner_id,expires_at,created_at,updated_at) values (1,?,?,?,?)'
            )
            .run('test-backup', Date.now() + 60_000, Date.now(), Date.now())
        await restarted.reconcile(storage)
        expect(await storage.stat(reservation.representation.objectKey)).not.toBeNull()
        db.$client.run('delete from media_backup_fences')
        await restarted.reconcile(storage)
        expect(await restarted.state('project', project.id)).toBe('deleted')
        expect(await storage.stat(reservation.representation.objectKey)).toBeNull()
        expect(
            db.$client.query('select count(*) as n from resource_lifecycle_events').get()
        ).toEqual({ n: 1 })
        expect(() =>
            db.$client.query('insert into projects(id,name) values (?,?)').run(project.id, 'Reused')
        ).toThrow('resource_identity_reserved')
    } finally {
        closeDatabase(db)
        await rm(root, { recursive: true, force: true })
    }
})

it('permanently deletes scheduled work with selected targets through the lifecycle boundary', async () => {
    const database = createDatabase(':memory:')
    try {
        await runMigrations(database)
        const manual = createManualStore(database)
        const { project } = await manual.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'Scheduled retirement',
            subjectId: 'operator',
            displayName: 'Operator',
        })
        const channel = (await manual.createChannel({
            projectId: project.id,
            subjectId: 'operator',
            name: 'Manual',
        }))!
        await manual.createPost({
            projectId: project.id,
            subjectId: 'operator',
            sourceContent: { body: { format: 'plain_text', text: 'Retained content' }, media: [] },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    scheduledAt: Date.now() + 86400000,
                },
            ],
        })
        const lifecycle = createResourceLifecycleStore(database)
        const impact = (await lifecycle.impact('project', project.id))!
        await lifecycle.mutate({
            kind: 'project',
            id: project.id,
            action: 'delete',
            actorId: 'operator',
            fingerprint: impact.fingerprint,
            confirmName: project.name,
            cancelPending: true,
            authorize: async () => true,
        })
        expect(await lifecycle.state('project', project.id)).toBe('deleted')
        expect(database.$client.query('pragma foreign_key_check').all()).toEqual([])
    } finally {
        closeDatabase(database)
    }
})

it('retires an image graph with derived previews and queues every object before deleting SQL ownership', async () => {
    const { createMediaAssetStore } = await import('./media-asset-store')
    const { previewFixturePng } = await import('./image-preview-fixture')
    const { createLocalMediaStore } = await import('@postdot/media')
    const { mkdtemp, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const root = await mkdtemp(join(tmpdir(), 'postdot-derived-retirement-'))
    const database = createDatabase(':memory:')
    try {
        await runMigrations(database)
        const manual = createManualStore(database)
        const { project } = await manual.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'Image graph',
            subjectId: 'operator',
            displayName: 'Operator',
        })
        const storage = createLocalMediaStore({
            rootDirectory: root,
            storeId: 'derived',
            maxObjectBytes: 2000000,
        })
        const media = createMediaAssetStore(database, storage)
        const bytes = previewFixturePng(40, 30)
        const reservation = (await media.reserveUpload({
            projectId: project.id,
            subjectId: 'operator',
            originalFilename: 'retained.png',
            contentType: 'image/png',
            expectedSize: bytes.length,
        }))!
        await media.upload({
            projectId: project.id,
            subjectId: 'operator',
            intentId: reservation.intent.id,
            source: new Blob([bytes]).stream(),
        })
        expect(
            (
                await media.finalizeUpload({
                    projectId: project.id,
                    subjectId: 'operator',
                    intentId: reservation.intent.id,
                })
            ).kind
        ).toBe('ready')
        const representations = (await media.getAsset(
            project.id,
            reservation.asset.id,
            'operator'
        ))!.representations
        expect(
            representations.filter(item => item.sourceRepresentationId !== null).length
        ).toBeGreaterThan(0)
        const lifecycle = createResourceLifecycleStore(database)
        await lifecycle.mutate({
            kind: 'project',
            id: project.id,
            action: 'delete',
            actorId: 'operator',
            fingerprint: (await lifecycle.impact('project', project.id))!.fingerprint,
            confirmName: project.name,
            authorize: async () => true,
        })
        expect(
            database.$client.query('select id from projects where id=?').get(project.id)
        ).toBeNull()
        expect(
            database.$client.query('select count(*) as count from resource_cleanup_objects').get()
        ).toEqual({ count: representations.length })
        expect(database.$client.query('pragma foreign_key_check').all()).toEqual([])
        expect(database.$client.query('pragma foreign_keys').get()).toEqual({ foreign_keys: 1 })
        expect(database.$client.query('pragma defer_foreign_keys').get()).toEqual({
            defer_foreign_keys: 0,
        })
        await createResourceLifecycleStore(database).reconcile(storage)
        expect(await lifecycle.state('project', project.id)).toBe('deleted')
        for (const representation of representations)
            expect(await storage.stat(representation.objectKey)).toBeNull()
    } finally {
        closeDatabase(database)
        await rm(root, { recursive: true, force: true })
    }
})

it('rolls back retirement and retains foreign-key enforcement when a dependency survives the deletion graph', async () => {
    const database = createDatabase(':memory:')
    try {
        await runMigrations(database)
        const manual = createManualStore(database)
        const { project } = await manual.createProject({
            workspaceId: await seedTestWorkspace(database),
            name: 'Protected',
            subjectId: 'operator',
            displayName: 'Operator',
        })
        database.$client.exec(
            'create table retirement_guard(project_id text references projects(id) on delete restrict)'
        )
        database.$client.query('insert into retirement_guard values (?)').run(project.id)
        const lifecycle = createResourceLifecycleStore(database)
        const input = {
            kind: 'project' as const,
            id: project.id,
            action: 'delete' as const,
            actorId: 'operator',
            fingerprint: (await lifecycle.impact('project', project.id))!.fingerprint,
            confirmName: project.name,
            authorize: async () => true,
        }
        await expect(lifecycle.mutate(input)).rejects.toThrow('FOREIGN KEY')
        expect(await lifecycle.state('project', project.id)).toBe('active')
        expect(
            database.$client.query('select id from projects where id=?').get(project.id)
        ).toEqual({ id: project.id })
        expect(database.$client.query('select * from resource_lifecycle_events').all()).toEqual([])
        expect(database.$client.query('pragma foreign_keys').get()).toEqual({ foreign_keys: 1 })
        expect(database.$client.query('pragma defer_foreign_keys').get()).toEqual({
            defer_foreign_keys: 0,
        })
        database.$client.exec('delete from retirement_guard')
        await lifecycle.mutate(input)
        expect(await lifecycle.state('project', project.id)).toBe('deleted')
    } finally {
        closeDatabase(database)
    }
})

it('waits out the cleanup grace before deleting a retired object (several servers)', async () => {
    const db = createDatabase(':memory:')
    try {
        await runMigrations(db)
        const now = Date.now()
        db.$client
            .query(
                `insert into resource_cleanup_objects (id, project_id, store_id, object_key, updated_at)
                 values ('recent', 'gone', 'grace-store', 'recent-key', ?1),
                        ('old', 'gone', 'grace-store', 'old-key', ?2)`
            )
            .run(now, now - 120_000)
        const deleted: string[] = []
        const storage = {
            storeId: 'grace-store',
            maxObjectBytes: 1,
            put: async () => ({}) as never,
            open: async () => null,
            stat: async () => null,
            delete: async (key: string) => {
                deleted.push(key)
            },
        }
        await createResourceLifecycleStore(db, { cleanupGraceMs: 60_000 }).reconcile(storage)
        expect(deleted).toEqual(['old-key'])
        await createResourceLifecycleStore(db).reconcile(storage)
        expect(deleted).toEqual(['old-key', 'recent-key'])
    } finally {
        closeDatabase(db)
    }
})

it('answers the lifecycle state of a whole page in one batch', async () => {
    const db = createDatabase(':memory:')
    try {
        await runMigrations(db)
        const manual = createManualStore(db)
        const workspaceId = await seedTestWorkspace(db)
        const lifecycle = createResourceLifecycleStore(db)
        const first = await manual.createProject({
            workspaceId,
            name: 'Batched first',
            subjectId: 'operator',
            displayName: 'Operator',
        })
        const second = await manual.createProject({
            workspaceId,
            name: 'Batched second',
            subjectId: 'operator',
            displayName: 'Operator',
        })

        // Ids without a lifecycle row stay absent, exactly as `state` reports them active.
        expect((await lifecycle.states('project', [first.project.id])).size).toBe(0)
        expect((await lifecycle.states('project', [])).size).toBe(0)

        const original = (await lifecycle.impact('project', second.project.id))!
        await lifecycle.mutate({
            kind: 'project',
            id: second.project.id,
            action: 'archive',
            actorId: 'operator',
            fingerprint: original.fingerprint,
            authorize: async () => true,
        })

        const states = await lifecycle.states('project', [
            first.project.id,
            second.project.id,
            second.project.id,
        ])
        expect([...states]).toEqual([[second.project.id, 'archived']])
        expect(await lifecycle.states('workspace', [workspaceId])).toEqual(new Map())
    } finally {
        closeDatabase(db)
    }
})

it('reads lifecycle state for more ids than one parameter list allows', async () => {
    const db = createDatabase(':memory:')
    try {
        await runMigrations(db)
        const { counter, handle } = countingDatabaseHandle(db)
        const lifecycle = createResourceLifecycleStore(handle)
        const ids = Array.from({ length: 1_200 }, (_, index) => `bulk-project-${index}`)
        db.$client.exec(
            ids
                .map(
                    id =>
                        `insert into resource_lifecycles (kind, resource_id, name, state, revision, actor_id, impact_json, updated_at)
                         values ('project', '${id}', '${id}', 'archived', 1, 'operator', '{}', 1)`
                )
                .join(';\n')
        )

        // One bounded statement per 500 ids: 1_200 ids never become 1_201 binds.
        counter.statements = 0
        const states = await lifecycle.states('project', ids)
        expect(counter.statements).toBe(3)
        expect(states.size).toBe(ids.length)
        expect(states.get(ids[0]!)).toBe('archived')
        expect(states.get(ids.at(-1)!)).toBe('archived')

        counter.statements = 0
        expect((await lifecycle.states('project', ids.slice(0, 500))).size).toBe(500)
        expect(counter.statements).toBe(1)

        counter.statements = 0
        expect((await lifecycle.states('project', ids.slice(0, 501))).size).toBe(501)
        expect(counter.statements).toBe(2)

        // Duplicates and blanks are dropped before a batch is built.
        counter.statements = 0
        expect(
            (await lifecycle.states('project', [...ids.slice(0, 250), ...ids.slice(0, 250), '']))
                .size
        ).toBe(250)
        expect(counter.statements).toBe(1)
    } finally {
        closeDatabase(db)
    }
})

it('reads a workspace impact for many projects at once and agrees with each project read', async () => {
    const db = createDatabase(':memory:')
    try {
        await runMigrations(db)
        const { counter, handle } = countingDatabaseHandle(db)
        const manual = createManualStore(handle)
        const lifecycle = createResourceLifecycleStore(handle)
        const workspaceId = await seedTestWorkspace(handle)
        const projects: string[] = []
        const channel = async (projectId: string, name: string) => {
            const created = await manual.createChannel({
                projectId,
                subjectId: 'operator',
                name,
            })
            if (created === null) throw new Error(`Channel ${name} was not created`)
            return created.id
        }
        for (const name of ['First', 'Second', 'Third']) {
            const created = await manual.createProject({
                workspaceId,
                name,
                subjectId: 'operator',
                displayName: 'Operator',
            })
            projects.push(created.project.id)
            const channelId = await channel(created.project.id, `${name} channel`)
            // Scheduled work lands in `pending` and in the per-state publication
            // counts, which are exactly the numbers the batch has to reproduce.
            await manual.createPost({
                projectId: created.project.id,
                subjectId: 'operator',
                sourceContent: {
                    body: { text: `${name} source`, format: 'plain_text' },
                    media: [],
                },
                publications: [1, 2].map(offset => ({
                    channelId,
                    deliveryMode: 'manual' as const,
                    scheduledAt: Date.now() + offset * 60_000,
                })),
            })
        }
        const requests = [
            ...projects.map(projectId => ({ kind: 'project' as const, id: projectId })),
            { kind: 'workspace' as const, id: workspaceId },
        ]

        // The batch is only an optimisation: every snapshot must be the one a
        // single read reports, fingerprint included.
        const single = []
        for (const request of requests)
            single.push(await lifecycle.impact(request.kind, request.id))
        expect(await lifecycle.impacts(requests)).toEqual(single)
        expect(single.at(-1)?.counts.publications).toBe(6)
        expect(single.at(-1)?.pending).toBe(6)

        // A workspace impact reads its projects with bounded `IN` lists, so the
        // number of statements does not follow the number of projects.
        const measure = async () => {
            counter.statements = 0
            const impact = await lifecycle.impacts([{ kind: 'workspace', id: workspaceId }])
            return { cost: counter.statements, impact }
        }
        const narrow = await measure()
        for (const name of ['Fourth', 'Fifth', 'Sixth', 'Seventh']) {
            const created = await manual.createProject({
                workspaceId,
                name,
                subjectId: 'operator',
                displayName: 'Operator',
            })
            await channel(created.project.id, `${name} channel`)
        }
        const wide = await measure()
        expect(wide.impact[0]?.projects).toHaveLength(7)
        expect(wide.impact[0]?.counts.channels).toBe(7)
        expect(wide.cost).toBe(narrow.cost)
    } finally {
        closeDatabase(db)
    }
})

it('counts a workspace once when a child project is requested across a chunk boundary', async () => {
    const db = createDatabase(':memory:')
    try {
        await runMigrations(db)
        const manual = createManualStore(db)
        const lifecycle = createResourceLifecycleStore(db)
        const workspaceId = await seedTestWorkspace(db)
        const projects: string[] = []
        for (const name of ['Overlap A', 'Overlap B']) {
            const created = await manual.createProject({
                workspaceId,
                name,
                subjectId: 'operator',
                displayName: 'Operator',
            })
            projects.push(created.project.id)
            await manual.createChannel({
                projectId: created.project.id,
                subjectId: 'operator',
                name: `${name} channel`,
            })
        }
        const workspaceOnly = await lifecycle.impact('workspace', workspaceId)
        expect(workspaceOnly?.projects.map(project => project.id)).toEqual([...projects].sort())
        expect(workspaceOnly?.counts.channels).toBe(2)

        // The child project is asked for on its own at index 0 and its workspace at
        // index 501, so the two ids land in different 500-id chunks: the child's row
        // comes back through `id in (...)` in the first chunk and again through
        // `workspace_id in (...)` in the second.
        const filler = Array.from({ length: 500 }, (_, index) => ({
            kind: 'project' as const,
            id: `absent-project-${index}`,
        }))
        const requests = [
            { kind: 'project' as const, id: projects[0]! },
            ...filler,
            { kind: 'workspace' as const, id: workspaceId },
        ]
        const batched = await lifecycle.impacts(requests)

        // One row per project, ordered by id, and the same snapshot the workspace
        // reports on its own — the fingerprint included.
        expect(batched.at(-1)).toEqual(workspaceOnly)
        expect(batched.at(-1)?.projects).toHaveLength(2)
        expect(batched.at(-1)?.counts.channels).toBe(2)
        expect(batched[0]).toEqual(await lifecycle.impact('project', projects[0]!))
    } finally {
        closeDatabase(db)
    }
})
