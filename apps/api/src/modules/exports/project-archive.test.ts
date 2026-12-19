import { describe, expect, it } from 'bun:test'

import { createZipWriter, ProjectArchiveVersionError, readZipEntries } from '@postdot/core'
import { createManualStore, createProjectArchiveStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import type { MediaStore } from '@postdot/media'

import { createProjectExportRuntime } from './export-runtime'
import {
    importProjectArchive,
    ProjectArchiveImportError,
    writeProjectArchive,
} from './project-archive'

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

const validContent = (headline: string) =>
    JSON.stringify({ headline, body: { text: 'Body', format: 'plain_text' }, media: [] })

/** A hand-built archive, for rows a real export would never produce. */
async function handBuiltArchive(collections: Record<string, unknown[]>): Promise<Uint8Array> {
    const chunks: Uint8Array[] = []
    const zip = createZipWriter(async chunk => {
        chunks.push(chunk)
    })
    const write = async (name: string, value: unknown) => {
        const sink = await zip.begin(name)
        await sink.write(new TextEncoder().encode(JSON.stringify(value)))
        await sink.close()
    }
    await write('manifest.json', {
        format: 'postdot-project-archive',
        schemaVersion: 1,
        exportedAt: 1_800_000_000_000,
        generator: 'test',
        project: { id: 'source-project', name: 'Source', timeZone: 'UTC' },
        counts: Object.fromEntries(
            Object.entries(collections).map(([name, rows]) => [name, rows.length])
        ),
        media: { assets: 0, bytes: 0, missing: 0 },
        skipped: [],
    })
    await write('project.json', { name: 'Source', time_zone: 'UTC' })
    for (const [name, rows] of Object.entries(collections))
        await write(`collections/${name}.json`, rows)
    await zip.finish()
    const archive = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
    let offset = 0
    for (const chunk of chunks) {
        archive.set(chunk, offset)
        offset += chunk.byteLength
    }
    return archive
}

async function importBytes(
    database: Parameters<typeof importProjectArchive>[0]['database'],
    manualStore: Parameters<typeof importProjectArchive>[0]['manualStore'],
    workspaceId: string,
    bytes: Uint8Array,
    clock: () => number
) {
    let counter = 0
    return importProjectArchive({
        source: (async function* () {
            yield bytes
        })(),
        database,
        manualStore,
        workspaceId,
        userId: 'archivist',
        displayName: 'Archivist',
        newId: () => `imported-${++counter}`,
        now: clock,
    })
}

async function projectCount(
    database: Awaited<ReturnType<typeof setup>>['database']
): Promise<number> {
    const row = await database.sql
        .statement<{ readonly count: number }>('select count(*) as count from "projects"')
        .get()
    return Number(row?.count)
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

    it('pages post tags past a page boundary inside one post', async () => {
        const { database, manualStore, workspaceId, project, actor, clock } = await setup()
        try {
            await database.sql
                .statement(
                    `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                    values ('post-1', ?1, 'Tagged', ?3, 1, ?2, 10, 10)`
                )
                .run(project.id, actor.id, validContent('Tagged'))
            for (let index = 0; index < 250; index += 1) {
                const tagId = `tag-${String(index).padStart(3, '0')}`
                await database.sql
                    .statement(
                        `insert into "project_tags" ("id", "project_id", "name", "normalized_name", "state", "created_at", "updated_at")
                        values (?1, ?2, ?3, ?3, 'active', 1, 1)`
                    )
                    .run(tagId, project.id, `Tag ${index}`)
                await database.sql
                    .statement(
                        `insert into "post_tags" ("project_id", "post_id", "tag_id", "created_at")
                        values (?1, 'post-1', ?2, 10)`
                    )
                    .run(project.id, tagId)
            }
            const chunks: Uint8Array[] = []
            const { manifest } = await writeProjectArchive({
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
            // One post owns every tag, so a cursor on post_id alone stops at 200.
            expect(manifest.counts.postTags).toBe(250)

            const archive = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
            let offset = 0
            for (const chunk of chunks) {
                archive.set(chunk, offset)
                offset += chunk.byteLength
            }
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.postTags).toBe(250)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('leaves claim tokens and leases out of a populated archive and names what was skipped', async () => {
        const { database, manualStore, workspaceId, project, actor, clock } = await setup()
        try {
            await database.sql
                .statement(
                    `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                    values ('post-1', ?1, 'Published', ?3, 1, ?2, 10, 10)`
                )
                .run(project.id, actor.id, validContent('Published'))
            await database.sql
                .statement(
                    `insert into "channels" ("id", "workspace_id", "name", "profile_version_id", "state", "revision", "created_at", "updated_at")
                    values ('channel-1', ?1, 'Channel', 'profile-1', 'active', 1, 10, 10)`
                )
                .run(workspaceId)
            await database.sql
                .statement(
                    `insert into "project_channel_attachments" ("project_id", "channel_id", "workspace_id", "state", "origin", "attached_at")
                    values (?1, 'channel-1', ?2, 'active', 'migrated', 10)`
                )
                .run(project.id, workspaceId)
            await database.sql
                .statement(
                    `insert into "publications" ("id", "project_id", "post_id", "channel_id", "delivery_mode", "review_state", "state",
                        "created_by_actor_id", "state_changed_by_actor_id",
                        "remote_removal_claim_token", "remote_removal_lease_expires_at", "remote_removal_effect_started_at",
                        "remote_edit_claim_token", "remote_pin_claim_token", "created_at", "updated_at")
                    values ('pub-1', ?1, 'post-1', 'channel-1', 'manual', 'compatible', 'draft', ?2, ?2,
                        'removal-secret', 999, 888, 'edit-secret', 'pin-secret', 10, 10)`
                )
                .run(project.id, actor.id)
            await database.sql
                .statement(
                    `insert into "publication_comment_replies" ("id", "project_id", "publication_id", "actor_id",
                        "root_uri", "parent_uri", "text", "connection_id", "credential_id", "account_id", "record_key",
                        "state", "attempts", "claim_token", "lease_expires_at", "effect_started_at", "created_at", "updated_at")
                    values ('reply-1', ?1, 'pub-1', ?2, 'at://root', 'at://parent', 'Thanks', 'conn-1', 'cred-1',
                        'acct-1', 'rec-1', 'running', 1, 'reply-secret', 999, 888, 10, 10)`
                )
                .run(project.id, actor.id)

            const chunks: Uint8Array[] = []
            const { manifest } = await writeProjectArchive({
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
            expect(manifest.counts.publications).toBe(1)
            expect(manifest.counts.publicationComments).toBe(1)
            const archive = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
            let offset = 0
            for (const chunk of chunks) {
                archive.set(chunk, offset)
                offset += chunk.byteLength
            }
            const entries = await readZipEntries([archive])
            const decoder = new TextDecoder()
            const keys = new Set<string>()
            for (const entry of entries) {
                if (!entry.name.startsWith('collections/')) continue
                const text = decoder.decode(entry.bytes)
                expect(text).not.toContain('removal-secret')
                expect(text).not.toContain('edit-secret')
                expect(text).not.toContain('pin-secret')
                expect(text).not.toContain('reply-secret')
                for (const row of JSON.parse(text) as Record<string, unknown>[])
                    for (const key of Object.keys(row)) keys.add(key)
            }
            expect(
                [...keys].filter(key => /claim_token|lease_expires|effect_started/.test(key))
            ).toEqual([])

            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.posts).toBe(1)
            expect(imported.skipped).toContain('publications')
            expect(imported.skipped).toContain('publicationComments')
            expect(imported.skipped).toContain('channels')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('preserves archived tags and trashed posts through a round trip', async () => {
        const { database, manualStore, workspaceId, project, actor, clock } = await setup()
        try {
            await database.sql
                .statement(
                    `insert into "project_tags" ("id", "project_id", "name", "normalized_name", "state", "archived_at", "created_at", "updated_at")
                    values ('tag-old', ?1, 'Retired', 'retired', 'archived', 5, 1, 5)`
                )
                .run(project.id)
            await database.sql
                .statement(
                    `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at", "deleted_at", "deleted_by_actor_id", "assignee_user_id")
                    values ('post-trashed', ?1, 'Trashed', ?3, 3, ?2, 10, 12, 20, ?2, 'source-only-user')`
                )
                .run(project.id, actor.id, validContent('Trashed'))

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
            const archive = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
            let offset = 0
            for (const chunk of chunks) {
                archive.set(chunk, offset)
                offset += chunk.byteLength
            }
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)

            const tag = await database.sql
                .statement<
                    { readonly state: string; readonly archived_at: number | null },
                    [string]
                >('select "state", "archived_at" from "project_tags" where "project_id" = ?1')
                .get(imported.projectId)
            expect(tag?.state).toBe('archived')
            expect(Number(tag?.archived_at)).toBe(5)
            const post = await database.sql
                .statement<
                    {
                        readonly assignee_user_id: string | null
                        readonly deleted_at: number | null
                        readonly source_revision: number
                    },
                    [string]
                >(
                    'select "assignee_user_id", "deleted_at", "source_revision" from "posts" where "project_id" = ?1'
                )
                .get(imported.projectId)
            expect(post?.assignee_user_id).toBeNull()
            expect(Number(post?.deleted_at)).toBe(20)
            expect(Number(post?.source_revision)).toBe(3)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('imports no dangling media ids', async () => {
        const { database, manualStore, workspaceId, project, actor, clock } = await setup()
        try {
            await database.sql
                .statement(
                    `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                    values ('post-media', ?1, 'With media', ?2, 1, ?3, 10, 10)`
                )
                .run(
                    project.id,
                    JSON.stringify({
                        headline: 'With media',
                        body: { text: 'Body', format: 'plain_text' },
                        media: [{ assetId: 'asset-not-in-archive' }],
                    }),
                    actor.id
                )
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
            const archive = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
            let offset = 0
            for (const chunk of chunks) {
                archive.set(chunk, offset)
                offset += chunk.byteLength
            }
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            const post = await database.sql
                .statement<{ readonly source_content: string }, [string]>(
                    'select "source_content" from "posts" where "project_id" = ?1'
                )
                .get(imported.projectId)
            const content = JSON.parse(post?.source_content ?? '{}') as { media?: unknown[] }
            expect(content.media).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a media-only post instead of importing it empty or dangling', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const before = await projectCount(database)
            const archive = await handBuiltArchive({
                posts: [
                    {
                        id: 'post-1',
                        title: 'Media only',
                        source_content: JSON.stringify({ media: [{ assetId: 'asset-1' }] }),
                        created_at: 10,
                        updated_at: 10,
                    },
                ],
            })
            await expect(
                importBytes(database, manualStore, workspaceId, archive, clock)
            ).rejects.toThrow()
            expect(await projectCount(database)).toBe(before)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('validates before writing and writes nothing for an invalid archive', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const before = await projectCount(database)
            const archive = await handBuiltArchive({
                tags: [
                    { id: 'tag-1', name: 'Launch', state: 'gone', created_at: 1, updated_at: 1 },
                ],
                posts: [
                    {
                        id: 'post-1',
                        title: 'Post',
                        source_content: validContent('Post'),
                        created_at: 10,
                        updated_at: 10,
                    },
                ],
            })
            await expect(
                importBytes(database, manualStore, workspaceId, archive, clock)
            ).rejects.toThrow()
            expect(await projectCount(database)).toBe(before)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rolls back the project and its rows when a late row fails to insert', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const before = await projectCount(database)
            // The blank title passes the archive schema; only the database
            // refuses it, after the project, tag and first post were written.
            const archive = await handBuiltArchive({
                tags: [{ id: 'tag-1', name: 'Launch', created_at: 1, updated_at: 1 }],
                posts: [
                    {
                        id: 'post-1',
                        title: 'Good',
                        source_content: validContent('Good'),
                        created_at: 10,
                        updated_at: 10,
                    },
                    {
                        id: 'post-2',
                        title: '',
                        source_content: validContent('Bad'),
                        created_at: 10,
                        updated_at: 10,
                    },
                ],
                postTags: [{ post_id: 'post-1', tag_id: 'tag-1', created_at: 10 }],
            })
            await expect(
                importBytes(database, manualStore, workspaceId, archive, clock)
            ).rejects.toThrow()
            expect(await projectCount(database)).toBe(before)
            const orphan = await database.sql
                .statement<{ readonly count: number }>(
                    'select count(*) as count from "posts" where "title" = \'Good\' and "project_id" not in (select "id" from "projects" where "name" = \'Archive source\')'
                )
                .get()
            expect(Number(orphan?.count ?? 0)).toBe(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    async function zipWith(entries: Readonly<Record<string, string>>): Promise<Uint8Array> {
        const chunks: Uint8Array[] = []
        const zip = createZipWriter(async chunk => {
            chunks.push(chunk)
        })
        for (const [name, body] of Object.entries(entries)) {
            const sink = await zip.begin(name)
            await sink.write(new TextEncoder().encode(body))
            await sink.close()
        }
        await zip.finish()
        const merged = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
        let offset = 0
        for (const chunk of chunks) {
            merged.set(chunk, offset)
            offset += chunk.byteLength
        }
        return merged
    }

    function manifestWith(overrides: Readonly<Record<string, unknown>>): string {
        return JSON.stringify({
            format: 'postdot-project-archive',
            schemaVersion: 1,
            exportedAt: 1,
            generator: 'test',
            project: { id: 'p1', name: 'P', timeZone: 'UTC' },
            counts: {},
            media: { assets: 0, bytes: 0, missing: 0 },
            skipped: [],
            ...overrides,
        })
    }

    it('answers a damaged archive with the import error, not a server error', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            let caught: unknown
            try {
                await importProjectArchive({
                    source: (async function* () {
                        yield new TextEncoder().encode('not a zip at all')
                    })(),
                    database,
                    manualStore,
                    workspaceId,
                    userId: 'archivist',
                    displayName: 'Archivist',
                    newId: () => 'imported-1',
                    now: clock,
                })
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(ProjectArchiveImportError)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses an archive from a newer format version', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const archive = await zipWith({ 'manifest.json': manifestWith({ schemaVersion: 2 }) })
            let caught: unknown
            try {
                await importProjectArchive({
                    source: (async function* () {
                        yield archive
                    })(),
                    database,
                    manualStore,
                    workspaceId,
                    userId: 'archivist',
                    displayName: 'Archivist',
                    newId: () => 'imported-1',
                    now: clock,
                })
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(ProjectArchiveVersionError)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a manifest that breaks the archive contract', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const archive = await zipWith({
                'manifest.json': JSON.stringify({
                    format: 'postdot-project-archive',
                    schemaVersion: 1,
                }),
            })
            let caught: unknown
            try {
                await importProjectArchive({
                    source: (async function* () {
                        yield archive
                    })(),
                    database,
                    manualStore,
                    workspaceId,
                    userId: 'archivist',
                    displayName: 'Archivist',
                    newId: () => 'imported-1',
                    now: clock,
                })
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(ProjectArchiveImportError)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
