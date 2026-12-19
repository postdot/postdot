import {
    collectionEntryName,
    mediaEntryName,
    ProjectArchiveVersionError,
    projectArchiveCollections,
    projectArchiveFormat,
    projectArchiveImportedCollections,
    projectArchiveSchemaVersion,
    type ProjectArchiveCollection,
    type ProjectArchiveImportResult,
    type ProjectArchiveManifest,
} from '@postdot/core'
import { createZipWriter, readZipEntries } from '@postdot/core'
import type { createManualStore } from '@postdot/db'
import type { DatabaseHandle, ProjectArchiveStore } from '@postdot/db'
import type { MediaStore } from '@postdot/media'

/**
 * Builds and reads project archives.
 *
 * Writing never holds the archive in memory: collections are read page by page,
 * each document is streamed into the zip as it is read, and media objects are
 * copied from the store chunk by chunk. The whole file is one `put` stream on the
 * media store, so a large project costs a page of rows and a buffer per chunk.
 */

const pageSize = 200
const encoder = new TextEncoder()

export interface WriteArchiveInput {
    readonly projectId: string
    readonly store: Pick<ProjectArchiveStore, 'page' | 'projectDocument' | 'cursorOf'>
    readonly media: MediaStore
    /** Original media objects of the project, newest last. */
    readonly mediaObjects: readonly {
        readonly assetId: string
        readonly fileName: string
        readonly objectKey: string
        readonly byteSize: number
    }[]
    readonly write: (chunk: Uint8Array) => void | Promise<void>
    readonly now: () => number
    readonly generator: string
}

export async function writeProjectArchive(
    input: WriteArchiveInput
): Promise<{ readonly manifest: ProjectArchiveManifest }> {
    const project = await input.store.projectDocument(input.projectId)
    if (project === null) throw new Error('The project does not exist')
    const zip = createZipWriter(input.write)
    const counts: Record<string, number> = {}
    const skipped: string[] = []

    for (const collection of projectArchiveCollections) {
        if (collection === 'categories' || collection === 'feeds' || collection === 'feedItems') {
            skipped.push(collection)
            continue
        }
        if (collection === 'mediaAssets') continue
        const sink = await zip.begin(collectionEntryName(collection))
        let after = ''
        let count = 0
        await sink.write(encoder.encode('['))
        for (;;) {
            const rows = await input.store.page({
                projectId: input.projectId,
                collection,
                after,
                limit: pageSize,
            })
            if (rows.length === 0) break
            for (const row of rows) {
                await sink.write(
                    encoder.encode(`${count === 0 ? '\n' : ',\n'}${JSON.stringify(row)}`)
                )
                count += 1
            }
            const last = rows[rows.length - 1]
            if (last === undefined) break
            after = input.store.cursorOf(collection, last)
        }
        await sink.write(encoder.encode(`${count === 0 ? '' : '\n'}]`))
        await sink.close()
        counts[collection] = count
    }

    let mediaBytes = 0
    let missingMedia = 0
    for (const object of input.mediaObjects) {
        const read = await input.media.open(object.objectKey)
        if (read === null) {
            missingMedia += 1
            continue
        }
        const sink = await zip.begin(mediaEntryName(object.assetId, object.fileName))
        const reader = read.stream.getReader()
        try {
            for (;;) {
                const { done, value } = await reader.read()
                if (done) break
                if (value === undefined) continue
                await sink.write(value)
                mediaBytes += value.byteLength
            }
        } finally {
            reader.releaseLock()
        }
        await sink.close()
        counts.mediaAssets = (counts.mediaAssets ?? 0) + 1
    }

    const manifest: ProjectArchiveManifest = {
        format: projectArchiveFormat,
        schemaVersion: projectArchiveSchemaVersion,
        exportedAt: input.now(),
        generator: input.generator,
        project: {
            id: String(project.id),
            name: String(project.name),
            timeZone: String(project.time_zone),
        },
        counts,
        media: { assets: counts.mediaAssets ?? 0, bytes: mediaBytes, missing: missingMedia },
        skipped: [...skipped, ...projectArchiveCollections.filter(name => !(name in counts))],
    }
    const sink = await zip.begin('manifest.json')
    await sink.write(encoder.encode(JSON.stringify(manifest, null, 2)))
    await sink.close()
    // The project document follows the manifest so a reader can show a project
    // name before it parses a single collection.
    const projectSink = await zip.begin('project.json')
    await projectSink.write(encoder.encode(JSON.stringify(project, null, 2)))
    await projectSink.close()
    await zip.finish()
    return { manifest }
}

export class ProjectArchiveImportError extends Error {
    constructor(
        readonly code: 'not_a_postdot_archive' | 'unsupported_collection' | 'empty_archive',
        message: string
    ) {
        super(message)
        this.name = 'ProjectArchiveImportError'
    }
}

function decodeJson<T>(bytes: Uint8Array, name: string): T {
    try {
        return JSON.parse(new TextDecoder().decode(bytes)) as T
    } catch {
        throw new ProjectArchiveImportError('not_a_postdot_archive', `${name} is not JSON`)
    }
}

function normalizeTagName(name: string): string {
    return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

export interface ImportArchiveInput {
    readonly source: AsyncIterable<Uint8Array>
    readonly database: DatabaseHandle
    readonly manualStore: Pick<ReturnType<typeof createManualStore>, 'createProject'>
    readonly workspaceId: string
    readonly userId: string
    readonly displayName: string
    readonly newId: () => string
    readonly now: () => number
    /** The name to give the new project, when the person chose one. */
    readonly name?: string
}

/**
 * Recreates the writing side of an archive as a new project: the project itself,
 * its tags, signatures, posts and post tags.
 *
 * Channels, publications, comments and media are archived but not recreated:
 * a channel carries a workspace profile version and a connection, which belong
 * to the workspace receiving the archive rather than to the project inside it.
 * The result names what was skipped so an import never silently drops content.
 */
export async function importProjectArchive(
    input: ImportArchiveInput
): Promise<ProjectArchiveImportResult> {
    const entries = await readZipEntries(input.source)
    if (entries.length === 0)
        throw new ProjectArchiveImportError('empty_archive', 'The archive is empty')
    const byName = new Map(entries.map(entry => [entry.name, entry.bytes]))
    const manifestBytes = byName.get('manifest.json')
    if (manifestBytes === undefined)
        throw new ProjectArchiveImportError('not_a_postdot_archive', 'The archive has no manifest')
    const manifest = decodeJson<ProjectArchiveManifest>(manifestBytes, 'manifest.json')
    if (manifest.format !== projectArchiveFormat)
        throw new ProjectArchiveImportError(
            'not_a_postdot_archive',
            'The archive was not written by Postdot'
        )
    if (manifest.schemaVersion > projectArchiveSchemaVersion)
        throw new ProjectArchiveVersionError(manifest.schemaVersion, projectArchiveSchemaVersion)

    const projectDocument = byName.get('project.json')
    const project =
        projectDocument === undefined
            ? null
            : decodeJson<Record<string, unknown>>(projectDocument, 'project.json')
    const created = await input.manualStore.createProject({
        name: input.name ?? (typeof project?.name === 'string' ? project.name : 'Imported project'),
        subjectId: input.userId,
        displayName: input.displayName,
        workspaceId: input.workspaceId,
        timeZone: typeof project?.time_zone === 'string' ? project.time_zone : undefined,
        clientId: null,
    })
    const projectId = created.project.id
    const actorId = created.actor.id
    const counts: Record<string, number> = {}
    const skipped = new Set<string>()
    const tagIds = new Map<string, string>()

    const rowsOf = (collection: ProjectArchiveCollection): Record<string, unknown>[] => {
        const bytes = byName.get(collectionEntryName(collection))
        if (bytes === undefined) return []
        const parsed = decodeJson<unknown>(bytes, collectionEntryName(collection))
        if (!Array.isArray(parsed))
            throw new ProjectArchiveImportError(
                'not_a_postdot_archive',
                `${collection} is not a list`
            )
        return parsed.filter(
            (row): row is Record<string, unknown> => typeof row === 'object' && row !== null
        )
    }

    for (const row of rowsOf('tags')) {
        const id = input.newId()
        tagIds.set(String(row.id), id)
        await input.database.sql
            .statement(
                `insert into "project_tags" ("id", "project_id", "name", "normalized_name", "state", "created_at", "updated_at")
                values (?1, ?2, ?3, ?4, 'active', ?5, ?5)`
            )
            .run(
                id,
                projectId,
                String(row.name),
                normalizeTagName(String(row.name)),
                Number(row.created_at ?? input.now())
            )
        counts.tags = (counts.tags ?? 0) + 1
    }

    for (const row of rowsOf('signatures')) {
        await input.database.sql
            .statement(
                `insert into "project_signatures" ("id", "project_id", "text", "is_default", "revision", "created_at", "updated_at")
                values (?1, ?2, ?3, ?4, 1, ?5, ?5)`
            )
            .run(
                input.newId(),
                projectId,
                String(row.text ?? ''),
                row.is_default === 1 || row.is_default === true ? 1 : 0,
                Number(row.created_at ?? input.now())
            )
        counts.signatures = (counts.signatures ?? 0) + 1
    }

    const postIds = new Map<string, string>()
    for (const row of rowsOf('posts')) {
        if (actorId === null) break
        const id = input.newId()
        postIds.set(String(row.id), id)
        await input.database.sql
            .statement(
                `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
                values (?1, ?2, ?3, ?4, 1, ?5, ?6, ?6)`
            )
            .run(
                id,
                projectId,
                typeof row.title === 'string' ? row.title : null,
                typeof row.source_content === 'string' ? row.source_content : '{}',
                actorId,
                Number(row.created_at ?? input.now())
            )
        counts.posts = (counts.posts ?? 0) + 1
    }

    for (const row of rowsOf('postTags')) {
        const postId = postIds.get(String(row.post_id))
        const tagId = tagIds.get(String(row.tag_id))
        if (postId === undefined || tagId === undefined) continue
        await input.database.sql
            .statement(
                `insert into "post_tags" ("project_id", "post_id", "tag_id", "created_at") values (?1, ?2, ?3, ?4)
                on conflict do nothing`
            )
            .run(projectId, postId, tagId, Number(row.created_at ?? input.now()))
        counts.postTags = (counts.postTags ?? 0) + 1
    }

    for (const collection of projectArchiveCollections) {
        if (projectArchiveImportedCollections.includes(collection)) continue
        if (collection === 'mediaAssets') continue
        if (rowsOf(collection).length > 0) skipped.add(collection)
    }
    for (const collection of manifest.skipped) skipped.add(collection)

    return { projectId, counts, skipped: [...skipped] }
}
