import { describe, expect, it } from 'bun:test'

import { createZipWriter, ProjectArchiveVersionError, readZipEntries } from '@postdot/core'
import {
    createManualStore,
    createProjectArchiveStore,
    createProjectGuidelineStore,
    createProjectMethodsStore,
    createProjectSourceStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import type { MediaStore } from '@postdot/media'

import { createProjectExportRuntime, projectExportDefaults } from './export-runtime'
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
    // The person who imports: guidelines and methods name their keeper by user id.
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('archivist', 'Archivist', 'archivist@postdot.test', 1, 1, 1)
             on conflict do nothing`
        )
        .run()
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
            await database.sql
                .statement(
                    `insert into project_sources (id, project_id, kind, name, address, created_by_actor_id, created_at, updated_at, ours_at, ours_by_actor_id, auto_named)
                 values ('source', ?1, 'page', 'Garden', 'https://garden.example', ?2, 1, 1, 500, ?2, 0)`
                )
                .run(project.id, actor.id)
            await database.sql
                .statement(
                    `insert into project_sources (id, project_id, kind, name, address, credential_id, created_by_actor_id, created_at, updated_at)
                 values ('private-source', ?1, 'page', 'Private handbook', 'https://vault.example/secret-page', 'connection-1', ?2, 2, 2)`
                )
                .run(project.id, actor.id)
            await database.sql
                .statement(
                    `insert into project_sources (id, project_id, kind, name, created_by_actor_id, created_at, updated_at)
                 values ('note-source', ?1, 'note', 'Field notes', ?2, 3, 3)`
                )
                .run(project.id, actor.id)
            await database.sql
                .statement(
                    `insert into project_source_documents (id, project_id, source_id, path, address, title, body, terms, char_count, byte_size, content_hash, updated_at)
                 values ('note-doc', ?1, 'note-source', 'note.md', 'note://note-source', 'Field notes', 'Harvest notes words', 'harvest notes words', 19, 19, 'hash', 3)`
                )
                .run(project.id)
            await database.sql
                .statement(
                    `insert into "media_assets" ("id", "project_id", "original_filename", "state", "created_by_actor_id", "created_at", "updated_at")
                 values ('asset-1', ?1, 'guide.txt', 'ready', ?2, 4, 4)`
                )
                .run(project.id, actor.id)
            await database.sql
                .statement(
                    `insert into project_sources (id, project_id, kind, name, media_asset_id, created_by_actor_id, created_at, updated_at)
                 values ('file-source', ?1, 'file', 'guide.txt', 'asset-1', ?2, 4, 4)`
                )
                .run(project.id, actor.id)
            await database.sql
                .statement(
                    `insert into project_methods (id, project_id, origin, name, serves, lines, state, portraits, created_at, updated_at)
                 values ('method', ?1, 'project', 'Harvest report', 'News', ?2, 'kept', '[]', 5, 5)`
                )
                .run(
                    project.id,
                    JSON.stringify(['Name the harvest first', 'Close with what changed'])
                )
            await database.sql
                .statement(
                    `insert into project_methods (id, project_id, key, origin, name, serves, lines, state, portraits, created_at, updated_at)
                 values ('builtin', ?1, 'developers', 'postdot', '', 'the readers are developers', '[]', 'kept', '[]', 6, 6)`
                )
                .run(project.id)
            await database.sql
                .statement(
                    `insert into project_methods (id, project_id, origin, name, serves, lines, state, portraits, created_at, updated_at)
                 values ('waiting', ?1, 'person', 'Waiting idea', 'News', ?2, 'waiting', '[]', 7, 7)`
                )
                .run(project.id, JSON.stringify(['A line one', 'A line two']))
            await database.sql
                .statement(
                    `insert into project_guidelines (id, project_id, topic, statement, source, basis, origins, revision, created_at, updated_at)
                 values ('guide', ?1, 'tone', 'Write in a warm voice', 'studio', 'warm voice', ?2, 2, 8, 8)`
                )
                .run(
                    project.id,
                    JSON.stringify([
                        {
                            postId: 'post-0',
                            publicationId: 'pub-9',
                            title: 'Post 0',
                            way: 'Final',
                            at: 42,
                        },
                    ])
                )
            // A rule for one channel: with no channels in the new project, it would hold for all.
            await database.sql
                .statement(
                    `insert into project_guidelines (id, project_id, topic, statement, channel_ids, source, origins, revision, created_at, updated_at)
                 values ('scoped', ?1, 'tone', 'Write in English', '["channel"]', 'studio', '[]', 1, 9, 9)`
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
            media.objects.set(
                'obj-1',
                new TextEncoder().encode('Library guide words for the harvest.')
            )
            const store = createProjectArchiveStore(database)
            const chunks: Uint8Array[] = []
            const { manifest } = await writeProjectArchive({
                projectId: project.id,
                store,
                media,
                mediaObjects: [
                    { assetId: 'asset-1', fileName: 'guide.txt', objectKey: 'obj-1', byteSize: 37 },
                ],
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
            expect(manifest.counts.sources).toBe(4)
            expect(manifest.counts.methods).toBe(2)
            expect(manifest.counts.guidelines).toBe(2)
            expect(manifest.counts.mediaAssets).toBe(1)
            expect([...manifest.skipped].sort()).toEqual(['categories', 'feedItems', 'feeds'])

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
            expect(imported.counts).toMatchObject({
                tags: 1,
                posts: 3,
                postTags: 3,
                sources: 3,
                methods: 2,
                guidelines: 1,
            })
            expect(imported.projectId).not.toBe(project.id)
            expect(imported.skipped).toContain('sourcesPrivate')
            expect(imported.skipped).toContain('guidelines')
            expect(imported.skipped).not.toContain('sources')
            const entries = await readZipEntries([archive])
            const contents = entries.map(entry => new TextDecoder().decode(entry.bytes)).join('')
            expect(contents).toContain('https://garden.example')
            expect(contents).toContain('Harvest notes words')
            expect(contents).toContain('Harvest report')
            expect(contents).toContain('Write in a warm voice')
            // The private source travelled by name only: no address, no connection.
            expect(contents).toContain('Private handbook')
            expect(contents).not.toContain('https://vault.example/secret-page')
            expect(contents).not.toContain('connection-1')
            expect(contents).not.toContain('Waiting idea')

            const sourceStore = createProjectSourceStore(database)
            const importedSources = await sourceStore.list(imported.projectId)
            expect(importedSources.map(source => source.kind).sort()).toEqual([
                'file',
                'note',
                'page',
            ])
            const page = importedSources.find(source => source.kind === 'page')
            expect(page?.address).toBe('https://garden.example/')
            expect(page?.state).toBe('reading')
            expect(page?.oursAt).not.toBeNull()
            expect(page?.credentialId).toBeNull()
            const note = importedSources.find(source => source.kind === 'note')
            expect(
                note === undefined ? null : await sourceStore.noteText(imported.projectId, note.id)
            ).toBe('Harvest notes words')
            const fileSource = importedSources.find(source => source.kind === 'file')
            expect(fileSource?.mediaAssetId).toBeNull()
            const importedDocuments = await sourceStore.listAllProjectDocuments(imported.projectId)
            expect(
                importedDocuments.find(document => document.sourceId === fileSource?.id)?.body
            ).toContain('Library guide words')
            // The original project keeps its own rows, private source included.
            expect(await sourceStore.list(project.id)).toHaveLength(4)

            const importedMethods = await createProjectMethodsStore(database).list(
                imported.projectId
            )
            expect(importedMethods).toHaveLength(2)
            expect(importedMethods.find(method => method.key === 'developers')).toMatchObject({
                origin: 'postdot',
                name: '',
                lines: [],
            })
            expect(importedMethods.find(method => method.key === null)).toMatchObject({
                origin: 'project',
                name: 'Harvest report',
                lines: ['Name the harvest first', 'Close with what changed'],
            })

            const importedGuidelines = await createProjectGuidelineStore(database).list(
                imported.projectId
            )
            expect(importedGuidelines).toHaveLength(1)
            expect(importedGuidelines[0]).toMatchObject({
                topic: 'tone',
                statement: 'Write in a warm voice',
                channelIds: null,
                sourceRef: null,
                basisMessageId: null,
            })
            const origin = importedGuidelines[0]?.origins[0]
            expect(origin?.publicationId).toBeNull()
            expect(origin?.postId).not.toBe('post-0')
            const importedPostIds = (
                await database.sql
                    .statement<{ readonly id: string }, [string]>(
                        'select "id" from "posts" where "project_id" = ?1'
                    )
                    .all(imported.projectId)
            ).map(row => row.id)
            expect(importedPostIds).toContain(origin?.postId ?? 'none')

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
            // Each attempt writes a unique key named by its claim token.
            expect(ready?.mediaKey).toMatch(
                new RegExp(`^exports/${project.id}/export-1/[^/]+\\.zip$`)
            )
            expect(media.objects.has(ready?.mediaKey ?? '')).toBe(true)
            // The download window runs from readiness, not from the request:
            // the requested expiry (20) is long past by completion time here.
            expect(ready?.expiresAt).toBe(
                (ready?.completedAt ?? 0) + projectExportDefaults.linkTtlMs
            )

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

    it('imports the posts and leaves out a hand-made source pointing at a private address', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const archive = await handBuiltArchive({
                posts: [
                    {
                        id: 'post-1',
                        title: 'Post 1',
                        source_content: validContent('Post 1'),
                        created_at: 10,
                        updated_at: 10,
                    },
                ],
                sources: [
                    { id: 'ok', kind: 'page', name: 'Garden', address: 'https://garden.example' },
                    {
                        id: 'bad',
                        kind: 'site',
                        name: 'Loopback',
                        address: 'https://127.0.0.1/admin',
                    },
                ],
            })
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.posts).toBe(1)
            expect(imported.counts.sources).toBe(1)
            expect(imported.skipped).toContain('sources')
            const sources = await createProjectSourceStore(database).list(imported.projectId)
            expect(sources.map(source => source.name)).toEqual(['Garden'])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('imports the posts and leaves out a hand-made note longer than a note may be', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const archive = await handBuiltArchive({
                posts: [
                    {
                        id: 'post-1',
                        title: 'Post 1',
                        source_content: validContent('Post 1'),
                        created_at: 10,
                        updated_at: 10,
                    },
                ],
                sources: [
                    {
                        id: 'long-note',
                        kind: 'note',
                        name: 'Long',
                        note_text: 'x'.repeat(100_001),
                    },
                ],
            })
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.posts).toBe(1)
            expect(imported.counts.sources).toBeUndefined()
            expect(imported.skipped).toContain('sources')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('imports the posts and leaves out a hand-made archive naming a built-in method it does not know', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const archive = await handBuiltArchive({
                posts: [
                    {
                        id: 'post-1',
                        title: 'Post 1',
                        source_content: validContent('Post 1'),
                        created_at: 10,
                        updated_at: 10,
                    },
                ],
                methods: [
                    {
                        id: 'method-1',
                        key: 'no_such_method',
                        origin: 'postdot',
                        name: '',
                        serves: '',
                        lines: '[]',
                        state: 'kept',
                        portraits: '[]',
                    },
                ],
            })
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.posts).toBe(1)
            expect(imported.counts.methods).toBeUndefined()
            expect(imported.skipped).toContain('methods')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps the first sources of a hand-made archive carrying more than a project may hold', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const archive = await handBuiltArchive({
                posts: [
                    {
                        id: 'post-1',
                        title: 'Post 1',
                        source_content: validContent('Post 1'),
                        created_at: 10,
                        updated_at: 10,
                    },
                ],
                sources: Array.from({ length: 26 }, (_, index) => ({
                    id: `site-${index}`,
                    kind: 'site',
                    name: `Site ${index}`,
                    address: `https://site${index}.example`,
                })),
            })
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.posts).toBe(1)
            expect(imported.counts.sources).toBe(25)
            expect(imported.skipped).toContain('sources')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('imports the rest and names a hand-made private source as one to connect again', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const archive = await handBuiltArchive({
                sources: [
                    {
                        id: 'garden',
                        kind: 'page',
                        name: 'Garden',
                        address: 'https://garden.example',
                    },
                    { id: 'secret', kind: 'page', name: 'Secret handbook', private: 1 },
                ],
            })
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.sources).toBe(1)
            expect(imported.skipped).toContain('sourcesPrivate')
            const sources = await createProjectSourceStore(database).list(imported.projectId)
            expect(sources.map(source => source.name)).toEqual(['Garden'])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('still imports an older archive whose sources carry no words', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const archive = await handBuiltArchive({
                posts: [
                    {
                        id: 'post-1',
                        title: 'Old',
                        source_content: validContent('Old'),
                        created_at: 10,
                        updated_at: 10,
                    },
                ],
                sources: [
                    {
                        id: 'old-note',
                        kind: 'note',
                        name: 'Old note',
                        address: null,
                        media_asset_id: null,
                        created_at: 1,
                        updated_at: 1,
                    },
                ],
            })
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.posts).toBe(1)
            expect(imported.counts.sources).toBeUndefined()
            expect(imported.skipped).toContain('sources')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('restores a long sent file whole, in parts, and exports its parts joined', async () => {
        const { database, manualStore, workspaceId, clock } = await setup()
        try {
            const paragraph =
                'The orchard opens to local families with children on Friday afternoon. '.repeat(12)
            const text = [
                ...Array.from({ length: 139 }, () => paragraph),
                `${paragraph} zephyrfinch`,
            ].join('\n\n')
            const archive = await handBuiltArchive({
                sources: [
                    {
                        id: 'sent-file',
                        kind: 'file',
                        name: 'guide.txt',
                        address: null,
                        media_asset_id: null,
                        file_text: text,
                        created_at: 1,
                        updated_at: 1,
                    },
                ],
            })
            const imported = await importBytes(database, manualStore, workspaceId, archive, clock)
            expect(imported.counts.sources).toBe(1)
            const store = createProjectSourceStore(database)
            const [file] = (await store.list(imported.projectId)).filter(
                source => source.kind === 'file'
            )
            expect(file).toBeDefined()
            const docs = await store.listDocuments(imported.projectId, file!.id)
            expect(docs.length).toBeGreaterThanOrEqual(3)
            expect(docs.every(doc => doc.charCount <= 40_000)).toBe(true)
            expect(docs.map(doc => doc.path)).toContain('file.md#part-0002')
            expect(await store.search(imported.projectId, 'zephyrfinch')).toHaveLength(1)

            const page = await createProjectArchiveStore(database).page({
                projectId: imported.projectId,
                collection: 'sources',
                after: '',
                limit: 10,
            })
            const row = page.find(candidate => candidate['kind'] === 'file')
            expect(String(row?.['file_text'])).toContain('zephyrfinch')
            expect(String(row?.['file_text']).length).toBeGreaterThan(40_000)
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

    it('fences completion to the lease holder and reclaims only a lapsed lease', async () => {
        const { database, project } = await setup()
        try {
            const store = createProjectArchiveStore(database)
            const t0 = 1_800_000_000_000
            const minute = 60_000
            const week = projectExportDefaults.linkTtlMs
            await store.request({
                id: 'export-lease',
                projectId: project.id,
                requestedByUserId: 'archivist',
                token: 'token-lease-1',
                createdAt: t0,
                expiresAt: t0 + week,
            })
            const attemptA = `exports/${project.id}/export-lease/a.zip`
            const attemptB = `exports/${project.id}/export-lease/b.zip`
            expect(
                await store.claim({
                    id: 'export-lease',
                    claimToken: 'attempt-a',
                    attemptKey: attemptA,
                    at: t0,
                    leaseExpiresAt: t0 + 30 * minute,
                })
            ).toBe(true)
            // A live lease cannot be taken, however the new attempt asks.
            expect(
                await store.claim({
                    id: 'export-lease',
                    claimToken: 'attempt-b',
                    attemptKey: attemptB,
                    at: t0 + 10 * minute,
                    leaseExpiresAt: t0 + 40 * minute,
                })
            ).toBe(false)
            expect(
                await store.heartbeat({
                    id: 'export-lease',
                    claimToken: 'attempt-b',
                    at: t0 + 20 * minute,
                    leaseExpiresAt: t0 + 50 * minute,
                })
            ).toBe(false)
            // The holder renews: past the original thirty minutes the row is
            // still claimed, and a heartbeat after lapse cannot revive it.
            expect(
                await store.heartbeat({
                    id: 'export-lease',
                    claimToken: 'attempt-a',
                    at: t0 + 20 * minute,
                    leaseExpiresAt: t0 + 50 * minute,
                })
            ).toBe(true)
            expect(await store.claimable(10, t0 + 40 * minute)).toEqual([])
            expect((await store.claimable(10, t0 + 51 * minute)).map(row => row.id)).toEqual([
                'export-lease',
            ])
            expect(
                await store.heartbeat({
                    id: 'export-lease',
                    claimToken: 'attempt-a',
                    at: t0 + 51 * minute,
                    leaseExpiresAt: t0 + 81 * minute,
                })
            ).toBe(false)
            expect(
                await store.claim({
                    id: 'export-lease',
                    claimToken: 'attempt-b',
                    attemptKey: attemptB,
                    at: t0 + 51 * minute,
                    leaseExpiresAt: t0 + 81 * minute,
                })
            ).toBe(true)

            const readyAt = t0 + 52 * minute
            const expiresAt = readyAt + week
            // The superseded attempt can neither finish nor fail the row.
            expect(
                await store.markReady({
                    id: 'export-lease',
                    claimToken: 'attempt-a',
                    mediaKey: attemptA,
                    bytes: 1,
                    at: readyAt,
                    expiresAt,
                })
            ).toBe(false)
            expect(
                await store.markFailed({
                    id: 'export-lease',
                    claimToken: 'attempt-a',
                    error: 'stale failure',
                    at: readyAt,
                })
            ).toBe(false)
            expect(
                await store.markReady({
                    id: 'export-lease',
                    claimToken: 'attempt-b',
                    mediaKey: attemptB,
                    bytes: 2,
                    at: readyAt,
                    expiresAt,
                })
            ).toBe(true)
            const row = await store.get(project.id, 'export-lease')
            expect(row?.status).toBe('ready')
            expect(row?.mediaKey).toBe(attemptB)
            expect(row?.expiresAt).toBe(expiresAt)
            // A late stale completion still cannot overwrite the ready archive.
            expect(
                await store.markReady({
                    id: 'export-lease',
                    claimToken: 'attempt-a',
                    mediaKey: attemptA,
                    bytes: 1,
                    at: readyAt + minute,
                    expiresAt: readyAt + minute + week,
                })
            ).toBe(false)
            expect((await store.get(project.id, 'export-lease'))?.mediaKey).toBe(attemptB)
            // The losing attempt's object stays queued; the winner left the queue.
            const pending = await store.pendingCleanups({ at: readyAt, limit: 10 })
            expect(pending.map(record => record.objectKey)).toEqual([attemptA])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('does not reclaim a long-running build whose heartbeat renews its lease', async () => {
        const { database, project } = await setup()
        try {
            const store = createProjectArchiveStore(database)
            const inner = memoryMediaStore()
            const t0 = 1_800_000_000_000
            const minute = 60_000
            let nowValue = t0
            let puts = 0
            let signalEntered!: () => void
            const entered = new Promise<void>(resolve => {
                signalEntered = resolve
            })
            let release!: () => void
            const gate = new Promise<void>(resolve => {
                release = resolve
            })
            const media: MediaStore = {
                ...inner,
                async put(key, source, options) {
                    puts += 1
                    if (puts === 1) {
                        signalEntered()
                        await gate
                    }
                    return inner.put(key, source, options)
                },
            }
            await store.request({
                id: 'export-long',
                projectId: project.id,
                requestedByUserId: 'archivist',
                token: 'token-long-1',
                createdAt: t0,
                expiresAt: t0 + projectExportDefaults.linkTtlMs,
            })
            const runtime = createProjectExportRuntime({
                database,
                store,
                media,
                now: () => nowValue,
                newId: () => 'attempt-long',
                leaseMs: 30 * minute,
                heartbeatMs: 2,
                generator: 'test',
            })
            const building = runtime.tick()
            try {
                await entered
                // Twenty minutes in, the heartbeat has renewed the lease well
                // past the original thirty-minute expiry.
                nowValue = t0 + 20 * minute
                const leaseExpiresAt = async () => {
                    const row = await database.sql
                        .statement<{ readonly lease_expires_at: number }>(
                            `select "lease_expires_at" from "project_exports" where "id" = 'export-long'`
                        )
                        .get()
                    return Number(row?.lease_expires_at ?? 0)
                }
                // The initial lease ends at t0+30m; a renewal at t0+20m moves
                // it to t0+50m, which is the value that proves a heartbeat ran.
                for (let attempt = 0; attempt < 2000; attempt += 1) {
                    if ((await leaseExpiresAt()) >= t0 + 50 * minute) break
                    await Bun.sleep(1)
                }
                expect(await leaseExpiresAt()).toBeGreaterThanOrEqual(t0 + 50 * minute)
                // Past the original expiry, a second leader finds nothing to take.
                nowValue = t0 + 40 * minute
                const rival = createProjectExportRuntime({
                    database,
                    store,
                    media,
                    now: () => nowValue,
                    newId: () => 'attempt-rival',
                    leaseMs: 30 * minute,
                    heartbeatMs: 60_000,
                    generator: 'test',
                })
                await rival.tick()
                expect(puts).toBe(1)
                expect((await store.get(project.id, 'export-long'))?.status).toBe('running')
            } finally {
                release()
                await building.catch(() => undefined)
            }
            expect((await store.get(project.id, 'export-long'))?.status).toBe('ready')
            expect(puts).toBe(1)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps the takeover archive when a superseded build finishes late', async () => {
        const { database, project } = await setup()
        try {
            const store = createProjectArchiveStore(database)
            const inner = memoryMediaStore()
            const t0 = 1_800_000_000_000
            const minute = 60_000
            let nowValue = t0
            let puts = 0
            let signalEntered!: () => void
            const entered = new Promise<void>(resolve => {
                signalEntered = resolve
            })
            let release!: () => void
            const gate = new Promise<void>(resolve => {
                release = resolve
            })
            const media: MediaStore = {
                ...inner,
                async put(key, source, options) {
                    puts += 1
                    if (puts === 1) {
                        signalEntered()
                        await gate
                    }
                    return inner.put(key, source, options)
                },
            }
            await store.request({
                id: 'export-race',
                projectId: project.id,
                requestedByUserId: 'archivist',
                token: 'token-race-1',
                createdAt: t0,
                expiresAt: t0 + projectExportDefaults.linkTtlMs,
            })
            let counter = 0
            const newId = () => `attempt-${++counter}`
            const first = createProjectExportRuntime({
                database,
                store,
                media,
                now: () => nowValue,
                newId,
                leaseMs: 30 * minute,
                heartbeatMs: 60_000,
                generator: 'test',
            })
            const building = first.tick()
            try {
                await entered
                // The first attempt stalls past its lease with no heartbeat, so
                // the second leader takes over and finishes with its own key.
                nowValue = t0 + 31 * minute
                const rival = createProjectExportRuntime({
                    database,
                    store,
                    media,
                    now: () => nowValue,
                    newId,
                    leaseMs: 30 * minute,
                    heartbeatMs: 60_000,
                    generator: 'test',
                })
                await rival.tick()
                const winnerKey = `exports/${project.id}/export-race/attempt-2.zip`
                expect((await store.get(project.id, 'export-race'))?.mediaKey).toBe(winnerKey)
                expect(inner.objects.has(winnerKey)).toBe(true)
            } finally {
                release()
                await building.catch(() => undefined)
            }
            // The stale attempt's object was discarded, not promoted over the winner.
            const ready = await store.get(project.id, 'export-race')
            expect(ready?.status).toBe('ready')
            expect(ready?.mediaKey).toBe(`exports/${project.id}/export-race/attempt-2.zip`)
            expect(inner.objects.has(`exports/${project.id}/export-race/attempt-1.zip`)).toBe(false)
            expect(inner.objects.has(ready?.mediaKey ?? '')).toBe(true)
            expect(puts).toBe(2)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('deletes an expired archive object, retrying a failed deletion', async () => {
        const { database, project } = await setup()
        try {
            const store = createProjectArchiveStore(database)
            const inner = memoryMediaStore()
            let deleteFailures = 0
            const media: MediaStore = {
                ...inner,
                async delete(key) {
                    if (deleteFailures > 0) {
                        deleteFailures -= 1
                        throw new Error('storage unavailable')
                    }
                    return inner.delete(key)
                },
            }
            const t0 = 1_800_000_000_000
            let nowValue = t0
            await store.request({
                id: 'export-expired',
                projectId: project.id,
                requestedByUserId: 'archivist',
                token: 'token-expired-1',
                createdAt: t0,
                expiresAt: t0 + 1,
            })
            const runtime = createProjectExportRuntime({
                database,
                store,
                media,
                now: () => nowValue,
                newId: () => 'attempt-expired',
                generator: 'test',
            })
            await runtime.tick()
            const ready = await store.get(project.id, 'export-expired')
            expect(ready?.status).toBe('ready')
            const key = ready?.mediaKey ?? ''
            expect(inner.objects.has(key)).toBe(true)

            // The window closes; the first deletion fails, so the object and
            // its key survive for the next pass instead of being forgotten.
            nowValue = ready?.expiresAt ?? t0
            deleteFailures = 1
            await runtime.tick()
            expect(inner.objects.has(key)).toBe(true)
            expect((await store.get(project.id, 'export-expired'))?.mediaKey).toBe(key)

            await runtime.tick()
            expect(inner.objects.has(key)).toBe(false)
            const cleaned = await store.get(project.id, 'export-expired')
            expect(cleaned?.status).toBe('ready')
            expect(cleaned?.mediaKey).toBeNull()
            expect(await store.pendingCleanups({ at: nowValue, limit: 10 })).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('closes the archive source when storage refuses the upload before reading it', async () => {
        const { database, project } = await setup()
        try {
            const store = createProjectArchiveStore(database)
            const rejectedUpload = Promise.withResolvers<ReadableStream<Uint8Array>>()
            const media: MediaStore = {
                ...memoryMediaStore(),
                async put(_key, source) {
                    rejectedUpload.resolve(source)
                    throw new Error('Storage unavailable')
                },
            }
            const at = 1_800_000_000_000
            await store.request({
                id: 'export-refused',
                projectId: project.id,
                requestedByUserId: 'archivist',
                token: 'token-refused-1',
                createdAt: at,
                expiresAt: at + projectExportDefaults.linkTtlMs,
            })
            const runtime = createProjectExportRuntime({
                database,
                store,
                media,
                now: () => at,
            })
            await runtime.tick()
            expect((await store.get(project.id, 'export-refused'))?.status).toBe('failed')
            const source = await rejectedUpload.promise
            const reader = source.getReader()
            try {
                expect((await reader.read()).done).toBe(true)
            } finally {
                await reader.cancel()
                reader.releaseLock()
            }
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('deletes a partial object from a failed build, retrying the sweep', async () => {
        const { database, project } = await setup()
        try {
            const store = createProjectArchiveStore(database)
            const inner = memoryMediaStore()
            let deleteFailures = 1
            const media: MediaStore = {
                ...inner,
                async put(key, source, options) {
                    await inner.put(key, source, options)
                    inner.objects.set(key, new TextEncoder().encode('partial'))
                    throw new Error('write broke')
                },
                async delete(key) {
                    if (deleteFailures > 0) {
                        deleteFailures -= 1
                        throw new Error('storage unavailable')
                    }
                    return inner.delete(key)
                },
            }
            const t0 = 1_800_000_000_000
            await store.request({
                id: 'export-partial',
                projectId: project.id,
                requestedByUserId: 'archivist',
                token: 'token-partial-1',
                createdAt: t0,
                expiresAt: t0 + projectExportDefaults.linkTtlMs,
            })
            const runtime = createProjectExportRuntime({
                database,
                store,
                media,
                now: () => t0,
                newId: () => 'attempt-partial',
                generator: 'test',
            })
            await runtime.tick()
            const failed = await store.get(project.id, 'export-partial')
            expect(failed?.status).toBe('failed')
            expect(failed?.mediaKey).toBeNull()
            // The immediate discard failed too, so the partial object is still
            // there, queued in the cleanup table rather than orphaned.
            expect(inner.objects.size).toBe(1)
            expect(
                (await store.pendingCleanups({ at: t0, limit: 10 })).map(record => record.objectKey)
            ).toEqual([...inner.objects.keys()])

            await runtime.tick()
            expect(inner.objects.size).toBe(0)
            expect(await store.pendingCleanups({ at: t0, limit: 10 })).toEqual([])
            expect((await store.get(project.id, 'export-partial'))?.status).toBe('failed')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('exports every post tag across page boundaries when post ids share prefixes', async () => {
        const { database, project, actor, clock } = await setup()
        try {
            await database.sql
                .statement(
                    `insert into "project_tags" ("id", "project_id", "name", "normalized_name", "state", "created_at", "updated_at")
                    values ('tag-1', ?1, 'Launch', 'launch', 'active', 1, 1)`
                )
                .run(project.id)
            // 199 padded ids, then 'p-2' at row 200 (the page boundary), followed by
            // 'p-20'..'p-24' whose character after 'p-2' ('0'..'4') sorts before ':'.
            const postIds = [
                ...Array.from(
                    { length: 199 },
                    (_, index) => `p-${String(index + 1).padStart(3, '0')}`
                ),
                'p-2',
                'p-20',
                'p-21',
                'p-22',
                'p-23',
                'p-24',
            ]
            for (const postId of postIds) {
                await database.sql
                    .statement(
                        `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                        values (?1, ?2, ?3, ?4, 1, ?5, 10, 10)`
                    )
                    .run(
                        postId,
                        project.id,
                        postId,
                        JSON.stringify({
                            headline: postId,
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
                    .run(project.id, postId)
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
            expect(manifest.counts.postTags).toBe(postIds.length)
            const entries = await readZipEntries(chunks)
            const postTagsEntry = entries.find(entry => entry.name === 'collections/postTags.json')
            expect(postTagsEntry).toBeDefined()
            const exported = JSON.parse(new TextDecoder().decode(postTagsEntry!.bytes)) as {
                post_id: string
            }[]
            expect(exported.map(row => row.post_id)).toEqual([...postIds].sort())
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('exports a links page once even when the project id sorts after "undefined"', async () => {
        const { database, workspaceId, clock } = await setup()
        try {
            const projectId = 'ws-links-project'
            await database.sql
                .statement(
                    `insert into "projects" ("id", "name", "time_zone", "workspace_id", "created_at", "updated_at")
                    values (?1, 'Links Project', 'UTC', ?2, 10, 10)`
                )
                .run(projectId, workspaceId)
            await database.sql
                .statement(
                    `insert into "links_pages" ("project_id", "name", "content_json", "revision", "created_at", "updated_at")
                    values (?1, 'Main links', '{}', 1, 10, 10)`
                )
                .run(projectId)

            const chunks: Uint8Array[] = []
            let writes = 0
            const { manifest } = await writeProjectArchive({
                projectId,
                store: createProjectArchiveStore(database),
                media: memoryMediaStore(),
                mediaObjects: [],
                write: async chunk => {
                    writes += 1
                    if (writes > 500) throw new Error('Archive writer looped on linksPage')
                    chunks.push(chunk)
                },
                now: clock,
                generator: 'test',
            })
            expect(manifest.counts.linksPage).toBe(1)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
