import { describe, expect, it } from 'bun:test'

import { readZipEntries } from '@postdot/core'
import { createManualStore, createProjectArchiveStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import type { MediaStore } from '@postdot/media'

import { createProjectExportRuntime } from './export-runtime'
import { importProjectArchive, writeProjectArchive } from './project-archive'

/** An in-memory media store, enough for the archive round trip. */
function memoryMediaStore(): MediaStore & { readonly objects: Map<string, Uint8Array> } {
    const objects = new Map<string, Uint8Array>()
    return {
        storeId: 'memory',
        maxObjectBytes: 1024 * 1024 * 1024,
        objects,
        async put(key, source) {
            const chunks: Uint8Array[] = []
            const reader = source.getReader()
            for (;;) {
                const { done, value } = await reader.read()
                if (done) break
                if (value !== undefined) chunks.push(value)
            }
            const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
            const merged = new Uint8Array(total)
            let offset = 0
            for (const chunk of chunks) {
                merged.set(chunk, offset)
                offset += chunk.byteLength
            }
            objects.set(key, merged)
            return { key, size: total, lastModified: new Date() }
        },
        async stat(key) {
            const bytes = objects.get(key)
            return bytes === undefined
                ? null
                : { key, size: bytes.byteLength, lastModified: new Date() }
        },
        async open(key) {
            const bytes = objects.get(key)
            if (bytes === undefined) return null
            return {
                metadata: { key, size: bytes.byteLength, lastModified: new Date() },
                range: null,
                stream: new ReadableStream<Uint8Array>({
                    start(controller) {
                        controller.enqueue(bytes)
                        controller.close()
                    },
                }),
            }
        },
        async delete(key) {
            objects.delete(key)
        },
    }
}

async function setup() {
    const database = (await openTestDatabase()).database
    let now = 1_800_000_000_000
    const manualStore = createManualStore(database, { now: () => (now += 1_000) })
    const workspaceId = await seedTestWorkspace(database)
    const { project, actor } = await manualStore.createProject({
        workspaceId,
        name: 'Archive source',
        subjectId: 'archivist',
        displayName: 'Archivist',
    })
    return { database, manualStore, workspaceId, project, actor, clock: () => (now += 1_000) }
}

describe('project archive', () => {
    it('exports the writing of a project and imports it as a new project', async () => {
        const { database, manualStore, workspaceId, project, actor, clock } = await setup()
        try {
            await database.sql
                .statement(
                    `insert into "project_tags" ("id", "project_id", "name", "normalized_name", "state", "created_at", "updated_at")
                    values ('tag-1', ?1, 'Launch', 'launch', 'active', 1, 1)`
                )
                .run(project.id)
            for (let index = 0; index < 3; index += 1) {
                await database.sql
                    .statement(
                        `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                        values (?1, ?2, ?3, ?4, 1, ?5, 10, 10)`
                    )
                    .run(
                        `post-${index}`,
                        project.id,
                        `Post ${index}`,
                        JSON.stringify({
                            headline: `Post ${index}`,
                            body: { text: 'Body', format: 'plain_text' },
                            media: [],
                        }),
                        actor.id
                    )
                await database.sql
                    .statement(
                        `insert into "post_tags" ("project_id", "post_id", "tag_id", "created_at")
                        values (?1, ?2, 'tag-1', 10)`
                    )
                    .run(project.id, `post-${index}`)
            }

            const media = memoryMediaStore()
            const store = createProjectArchiveStore(database)
            const chunks: Uint8Array[] = []
            const { manifest } = await writeProjectArchive({
                projectId: project.id,
                store,
                media,
                mediaObjects: [],
                write: async chunk => {
                    chunks.push(chunk)
                },
                now: clock,
                generator: 'test',
            })
            expect(manifest.schemaVersion).toBe(1)
            expect(manifest.counts.posts).toBe(3)
            expect(manifest.counts.tags).toBe(1)
            expect(manifest.counts.postTags).toBe(3)

            const archive = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
            let offset = 0
            for (const chunk of chunks) {
                archive.set(chunk, offset)
                offset += chunk.byteLength
            }

            const imported = await importProjectArchive({
                source: (async function* () {
                    yield archive
                })(),
                database,
                manualStore,
                workspaceId,
                userId: 'archivist',
                displayName: 'Archivist',
                newId: (() => {
                    let counter = 0
                    return () => `imported-${++counter}`
                })(),
                now: clock,
            })
            expect(imported.counts).toMatchObject({ tags: 1, posts: 3, postTags: 3 })
            expect(imported.projectId).not.toBe(project.id)

            const posts = await database.sql
                .statement<{ readonly count: number }, [string]>(
                    'select count(*) as count from "posts" where "project_id" = ?1'
                )
                .get(imported.projectId)
            expect(Number(posts?.count)).toBe(3)
            const tags = await database.sql
                .statement<{ readonly name: string }, [string]>(
                    'select "name" from "project_tags" where "project_id" = ?1'
                )
                .all(imported.projectId)
            expect(tags.map(tag => tag.name)).toEqual(['Launch'])
            const links = await database.sql
                .statement<{ readonly count: number }, [string]>(
                    'select count(*) as count from "post_tags" where "project_id" = ?1'
                )
                .get(imported.projectId)
            expect(Number(links?.count)).toBe(3)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('carries no column that could hold a secret', async () => {
        const { database, project, actor, clock } = await setup()
        try {
            await database.sql
                .statement(
                    `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                    values ('post-1', ?1, 'Visible title', '{}', 1, ?2, 10, 10)`
                )
                .run(project.id, actor.id)

            const chunks: Uint8Array[] = []
            await writeProjectArchive({
                projectId: project.id,
                store: createProjectArchiveStore(database),
                media: memoryMediaStore(),
                mediaObjects: [],
                write: async chunk => {
                    chunks.push(chunk)
                },
                now: clock,
                generator: 'test',
            })
            const entries = await readZipEntries(chunks)
            expect(entries.map(entry => entry.name)).toContain('manifest.json')
            const decoder = new TextDecoder()
            const denied = /ciphertext|secret|password|refresh_token|access_token|private_key/i
            const keys = new Set<string>()
            for (const entry of entries) {
                if (!entry.name.startsWith('collections/')) continue
                const rows = JSON.parse(decoder.decode(entry.bytes)) as Record<string, unknown>[]
                for (const row of rows) for (const key of Object.keys(row)) keys.add(key)
            }
            expect([...keys].filter(key => denied.test(key))).toEqual([])
            // The scan reads real rows: the post it exported is in the archive.
            expect(
                decoder.decode(
                    chunks.reduce(
                        (all, chunk) => new Uint8Array([...all, ...chunk]),
                        new Uint8Array()
                    )
                )
            ).toContain('Visible title')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('writes the archive from a request row and marks it ready', async () => {
        const { database, project, clock } = await setup()
        try {
            const media = memoryMediaStore()
            const store = createProjectArchiveStore(database)
            const request = await store.request({
                id: 'export-1',
                projectId: project.id,
                requestedByUserId: 'archivist',
                token: 'token-export-1',
                createdAt: 10,
                expiresAt: 20,
            })
            expect(request.status).toBe('queued')

            const runtime = createProjectExportRuntime({
                database,
                store,
                media,
                now: clock,
                generator: 'test',
            })
            await runtime.tick()

            const ready = await store.get(project.id, 'export-1')
            expect(ready?.status).toBe('ready')
            expect(ready?.bytes).toBeGreaterThan(0)
            expect(ready?.mediaKey).toBe(`exports/${project.id}/export-1.zip`)
            expect(media.objects.has(`exports/${project.id}/export-1.zip`)).toBe(true)

            // A second tick has nothing left to do and rewrites nothing.
            const size = ready?.bytes
            await runtime.tick()
            expect((await store.get(project.id, 'export-1'))?.bytes).toBe(size ?? -1)
            expect((await store.byToken('token-export-1'))?.id).toBe('export-1')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reads the archive page by page instead of all at once', async () => {
        const { database, project, actor, clock } = await setup()
        try {
            for (let index = 0; index < 450; index += 1) {
                await database.sql
                    .statement(
                        `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                        values (?1, ?2, ?3, '{}', 1, ?4, 10, 10)`
                    )
                    .run(
                        `post-${String(index).padStart(4, '0')}`,
                        project.id,
                        `Post ${index}`,
                        actor.id
                    )
            }
            const { countingDatabaseHandle } = await import('@postdot/db/testing')
            const counted = countingDatabaseHandle(database)
            const store = createProjectArchiveStore(counted.handle)
            const chunks: Uint8Array[] = []
            const { manifest } = await writeProjectArchive({
                projectId: project.id,
                store,
                media: memoryMediaStore(),
                mediaObjects: [],
                write: async chunk => {
                    chunks.push(chunk)
                },
                now: clock,
                generator: 'test',
            })
            expect(manifest.counts.posts).toBe(450)
            // Three pages of two hundred plus the closing page, not one query per row.
            expect(counted.counter.statements).toBeLessThan(60)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
