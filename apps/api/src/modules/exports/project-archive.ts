import {
    collectionEntryName,
    mediaEntryName,
    ProjectArchiveVersionError,
    projectArchiveCollections,
    projectArchiveFormat,
    projectArchiveImportedCollections,
    projectArchiveLimits,
    projectArchiveSchemaVersion,
    validateProjectArchiveGuidelineRows,
    validateProjectArchiveManifest,
    validateProjectArchiveMediaAssetRows,
    validateProjectArchiveMethodRows,
    validateProjectArchivePostRows,
    validateProjectArchivePostTagRows,
    validateProjectArchiveProjectDocument,
    validateProjectArchiveSignatureRows,
    validateProjectArchiveSourceRows,
    validateProjectArchiveTagRows,
    validateSourceContent,
    validationSuccess,
    type ProjectArchiveCollection,
    type ProjectGuidelineTopic,
    type ProjectArchiveImportResult,
    type ProjectArchiveManifest,
    type ProjectArchivePostRow,
    type ProjectArchiveProjectDocument,
    type ValidationIssue,
} from '@postdot/core'
import { createZipWriter, readZipEntries } from '@postdot/core'
import {
    createProjectGuidelineStore,
    createProjectMethodsStore,
    createProjectSourceStore,
    defineTransaction,
    type createManualStore,
} from '@postdot/db'
import type { DatabaseHandle, ProjectArchiveStore } from '@postdot/db'
import type { MediaStore } from '@postdot/media'

import { libraryServes } from '../methods/library'
import { prepareArchiveReading } from './archive-reading'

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

    for (const collection of projectArchiveCollections) {
        if (
            collection === 'categories' ||
            collection === 'feeds' ||
            collection === 'feedItems' ||
            collection === 'mediaAssets'
        )
            continue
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
        skipped: projectArchiveCollections.filter(name => !(name in counts)),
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
        readonly code:
            | 'not_a_postdot_archive'
            | 'unsupported_collection'
            | 'empty_archive'
            | 'invalid_archive',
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

function invalidArchive(issues: readonly ValidationIssue[]): ProjectArchiveImportError {
    const detail = issues
        .slice(0, 3)
        .map(issue => `${issue.path === '' ? 'archive' : issue.path}: ${issue.message}`)
        .join('; ')
    return new ProjectArchiveImportError('invalid_archive', `The archive is not valid: ${detail}`)
}

function domainIssue(path: string, code: string, message: string): ValidationIssue {
    return { path, code, message, severity: 'error', source: 'domain' }
}

/**
 * Source content with media references dropped. Media assets are archived but
 * not recreated by an import, so every reference would dangle in the new
 * project; `available` is the set of asset ids the import does recreate (none
 * today, kept explicit for the restore that may fill it).
 */
function withoutDanglingMedia(value: unknown, available: ReadonlySet<string>): unknown {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
    const content = value as Record<string, unknown>
    if (!Array.isArray(content.media)) return value
    return {
        ...content,
        media: content.media.filter(
            entry =>
                entry !== null &&
                typeof entry === 'object' &&
                available.has((entry as Record<string, unknown>).assetId as string)
        ),
    }
}

interface PreparedPost {
    readonly row: ProjectArchivePostRow
    readonly sourceContent: string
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
 * its tags, signatures, posts and post tags, its sources, the methods it uses
 * and its guidelines.
 *
 * Channels, publications, comments and media are archived but not recreated:
 * a channel carries a workspace profile version and a connection, which belong
 * to the workspace receiving the archive rather than to the project inside it.
 * A source read through a connection is not recreated either: only its name
 * travelled, and the result names it as a source to connect again. The result
 * names what was skipped so an import never silently drops content.
 *
 * The whole archive is validated against the import contract before anything
 * is written, then the project and its rows are created in one transaction:
 * a row only the database can refuse (a blank title, an over-long signature)
 * rolls the new project back with it, on either engine.
 */
export async function importProjectArchive(
    input: ImportArchiveInput
): Promise<ProjectArchiveImportResult> {
    // A damaged zip is an invalid archive, never a server failure: the reader's
    // errors become the import error the route answers with 422.
    let entries
    try {
        entries = await readZipEntries(input.source, {
            maxEntryBytes: projectArchiveLimits.maxEntryBytes,
            maxTotalBytes: projectArchiveLimits.maxBytes,
            maxEntries: projectArchiveLimits.maxEntries,
        })
    } catch (error) {
        throw new ProjectArchiveImportError(
            'not_a_postdot_archive',
            error instanceof Error ? error.message : 'The archive is damaged'
        )
    }
    if (entries.length === 0)
        throw new ProjectArchiveImportError('empty_archive', 'The archive is empty')
    const byName = new Map(entries.map(entry => [entry.name, entry.bytes]))
    const manifestBytes = byName.get('manifest.json')
    if (manifestBytes === undefined)
        throw new ProjectArchiveImportError('not_a_postdot_archive', 'The archive has no manifest')
    const manifestParsed = decodeJson<unknown>(manifestBytes, 'manifest.json')
    if (
        manifestParsed === null ||
        typeof manifestParsed !== 'object' ||
        (manifestParsed as { format?: unknown }).format !== projectArchiveFormat
    )
        throw new ProjectArchiveImportError(
            'not_a_postdot_archive',
            'The archive was not written by Postdot'
        )
    const manifest = validateProjectArchiveManifest(manifestParsed)
    if (!manifest.ok) throw invalidArchive(manifest.issues)
    if (manifest.value.schemaVersion > projectArchiveSchemaVersion)
        throw new ProjectArchiveVersionError(
            manifest.value.schemaVersion,
            projectArchiveSchemaVersion
        )

    const issues: ValidationIssue[] = []
    const parsedCollection = (collection: ProjectArchiveCollection): unknown => {
        const bytes = byName.get(collectionEntryName(collection))
        return bytes === undefined
            ? []
            : decodeJson<unknown>(bytes, collectionEntryName(collection))
    }

    const projectBytes = byName.get('project.json')
    const projectDocument =
        projectBytes === undefined
            ? validationSuccess<ProjectArchiveProjectDocument>({})
            : validateProjectArchiveProjectDocument(
                  decodeJson<unknown>(projectBytes, 'project.json')
              )
    if (!projectDocument.ok) issues.push(...projectDocument.issues)

    const tags = validateProjectArchiveTagRows(parsedCollection('tags'))
    if (!tags.ok)
        issues.push(...tags.issues.map(issue => ({ ...issue, path: `/tags${issue.path}` })))
    const signatures = validateProjectArchiveSignatureRows(parsedCollection('signatures'))
    if (!signatures.ok)
        issues.push(
            ...signatures.issues.map(issue => ({ ...issue, path: `/signatures${issue.path}` }))
        )
    const posts = validateProjectArchivePostRows(parsedCollection('posts'))
    if (!posts.ok)
        issues.push(...posts.issues.map(issue => ({ ...issue, path: `/posts${issue.path}` })))
    const postTags = validateProjectArchivePostTagRows(parsedCollection('postTags'))
    if (!postTags.ok)
        issues.push(...postTags.issues.map(issue => ({ ...issue, path: `/postTags${issue.path}` })))
    const mediaAssets = validateProjectArchiveMediaAssetRows(parsedCollection('mediaAssets'))
    if (!mediaAssets.ok)
        issues.push(
            ...mediaAssets.issues.map(issue => ({ ...issue, path: `/mediaAssets${issue.path}` }))
        )
    const sources = validateProjectArchiveSourceRows(parsedCollection('sources'))
    if (!sources.ok)
        issues.push(...sources.issues.map(issue => ({ ...issue, path: `/sources${issue.path}` })))
    const methods = validateProjectArchiveMethodRows(parsedCollection('methods'))
    if (!methods.ok)
        issues.push(...methods.issues.map(issue => ({ ...issue, path: `/methods${issue.path}` })))
    const guidelines = validateProjectArchiveGuidelineRows(parsedCollection('guidelines'))
    if (!guidelines.ok)
        issues.push(
            ...guidelines.issues.map(issue => ({ ...issue, path: `/guidelines${issue.path}` }))
        )
    if (issues.length > 0) throw invalidArchive(issues)
    if (
        !tags.ok ||
        !signatures.ok ||
        !posts.ok ||
        !postTags.ok ||
        !mediaAssets.ok ||
        !sources.ok ||
        !methods.ok ||
        !guidelines.ok ||
        !projectDocument.ok
    )
        throw invalidArchive(issues)

    const tagRows = tags.value
    const signatureRows = signatures.value
    const postRows = posts.value
    const postTagRows = postTags.value
    const mediaAssetRows = mediaAssets.value
    const sourceRows = sources.value
    const methodRows = methods.value
    const guidelineRows = guidelines.value

    const seenTagIds = new Set<string>()
    const seenTagNames = new Set<string>()
    for (const [index, row] of tagRows.entries()) {
        if (seenTagIds.has(row.id))
            issues.push(
                domainIssue(`/tags/${index}/id`, 'archive.duplicate_tag', 'The tag id is repeated')
            )
        seenTagIds.add(row.id)
        const normalized = normalizeTagName(row.name)
        if (seenTagNames.has(normalized))
            issues.push(
                domainIssue(
                    `/tags/${index}/name`,
                    'archive.duplicate_tag_name',
                    'The tag name is repeated'
                )
            )
        seenTagNames.add(normalized)
        const state = row.state ?? 'active'
        const archivedAt = row.archived_at ?? null
        if (state === 'archived' && archivedAt === null)
            issues.push(
                domainIssue(
                    `/tags/${index}/archived_at`,
                    'archive.tag_archive_inconsistent',
                    'An archived tag needs its archived time'
                )
            )
        if (state === 'active' && archivedAt !== null)
            issues.push(
                domainIssue(
                    `/tags/${index}/archived_at`,
                    'archive.tag_archive_inconsistent',
                    'An active tag cannot carry an archived time'
                )
            )
    }

    const seenSignatureIds = new Set<string>()
    let defaults = 0
    for (const [index, row] of signatureRows.entries()) {
        if (seenSignatureIds.has(row.id))
            issues.push(
                domainIssue(
                    `/signatures/${index}/id`,
                    'archive.duplicate_signature',
                    'The signature id is repeated'
                )
            )
        seenSignatureIds.add(row.id)
        if (row.is_default === 1 || row.is_default === true) defaults += 1
    }
    if (defaults > 1)
        issues.push(
            domainIssue(
                '/signatures',
                'archive.multiple_default_signatures',
                'More than one signature is the default'
            )
        )

    // Media assets are not recreated, so no imported post may reference one.
    const recreatedMediaIds: ReadonlySet<string> = new Set()
    const seenPostIds = new Set<string>()
    const preparedPosts: PreparedPost[] = []
    for (const [index, row] of postRows.entries()) {
        if (seenPostIds.has(row.id))
            issues.push(
                domainIssue(
                    `/posts/${index}/id`,
                    'archive.duplicate_post',
                    'The post id is repeated'
                )
            )
        seenPostIds.add(row.id)
        let parsed: unknown
        try {
            parsed = JSON.parse(row.source_content)
        } catch {
            issues.push(
                domainIssue(
                    `/posts/${index}/source_content`,
                    'archive.source_content_not_json',
                    'The post content is not JSON'
                )
            )
            continue
        }
        const content = validateSourceContent(withoutDanglingMedia(parsed, recreatedMediaIds))
        if (!content.ok) {
            for (const issue of content.issues)
                issues.push({ ...issue, path: `/posts/${index}/source_content${issue.path}` })
            continue
        }
        preparedPosts.push({ row, sourceContent: JSON.stringify(content.value) })
    }

    const seenPostTags = new Set<string>()
    for (const [index, row] of postTagRows.entries()) {
        const pair = `${row.post_id}:${row.tag_id}`
        if (seenPostTags.has(pair))
            issues.push(
                domainIssue(
                    `/postTags/${index}`,
                    'archive.duplicate_post_tag',
                    'The post tag pair is repeated'
                )
            )
        seenPostTags.add(pair)
        if (!seenPostIds.has(row.post_id))
            issues.push(
                domainIssue(
                    `/postTags/${index}/post_id`,
                    'archive.unknown_post',
                    'The post tag names a missing post'
                )
            )
        if (!seenTagIds.has(row.tag_id))
            issues.push(
                domainIssue(
                    `/postTags/${index}/tag_id`,
                    'archive.unknown_tag',
                    'The post tag names a missing tag'
                )
            )
    }

    // Sources, methods and guidelines are prepared in archive-reading: only a
    // malformed structure refuses the archive; what cannot come back is left
    // out there and named below through the skipped list.
    const prepared = await prepareArchiveReading({
        sourceRows,
        methodRows,
        guidelineRows,
        mediaAssetRows,
        entries,
        guidelineLimits: await createProjectGuidelineStore(input.database).limits(),
    })
    issues.push(...prepared.issues)
    if (issues.length > 0) throw invalidArchive(issues)
    const preparedSources = prepared.sources
    const preparedMethods = prepared.methods
    const preparedGuidelines = prepared.guidelines

    const skipped: string[] = []
    for (const collection of projectArchiveCollections) {
        if (projectArchiveImportedCollections.includes(collection)) continue
        if (collection === 'mediaAssets') {
            if (mediaAssetRows.length > 0 || entries.some(entry => entry.name.startsWith('media/')))
                skipped.push(collection)
            continue
        }
        const bytes = byName.get(collectionEntryName(collection))
        if (bytes === undefined) continue
        try {
            const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
            if (Array.isArray(parsed) && parsed.length > 0) skipped.push(collection)
        } catch {
            // A skipped collection is not recreated; its shape cannot block the rest.
        }
    }

    if (prepared.skippedPrivateSources) skipped.push('sourcesPrivate')
    if (prepared.skippedSources) skipped.push('sources')
    if (prepared.skippedMethods) skipped.push('methods')
    if (prepared.skippedGuidelines) skipped.push('guidelines')

    const runImport = defineTransaction(input.database, async () => {
        const created = await input.manualStore.createProject({
            name: input.name ?? projectDocument.value.name ?? manifest.value.project.name,
            subjectId: input.userId,
            displayName: input.displayName,
            workspaceId: input.workspaceId,
            timeZone: projectDocument.value.time_zone ?? manifest.value.project.timeZone,
            clientId: null,
        })
        const projectId = created.project.id
        const actorId = created.actor.id
        const counts: Record<string, number> = {}

        const tagIds = new Map<string, string>()
        for (const row of tagRows) {
            const id = input.newId()
            tagIds.set(row.id, id)
            const createdAt = row.created_at ?? input.now()
            await input.database.sql
                .statement(
                    `insert into "project_tags" ("id", "project_id", "name", "normalized_name", "state", "archived_at", "created_at", "updated_at")
                    values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
                )
                .run(
                    id,
                    projectId,
                    row.name,
                    normalizeTagName(row.name),
                    row.state ?? 'active',
                    row.archived_at ?? null,
                    createdAt,
                    row.updated_at ?? createdAt
                )
            counts.tags = (counts.tags ?? 0) + 1
        }

        for (const row of signatureRows) {
            const createdAt = row.created_at ?? input.now()
            await input.database.sql
                .statement(
                    `insert into "project_signatures" ("id", "project_id", "text", "is_default", "revision", "created_at", "updated_at")
                    values (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
                )
                .run(
                    input.newId(),
                    projectId,
                    row.text,
                    row.is_default === 1 || row.is_default === true ? 1 : 0,
                    row.revision ?? 1,
                    createdAt,
                    row.updated_at ?? createdAt
                )
            counts.signatures = (counts.signatures ?? 0) + 1
        }

        const postIds = new Map<string, string>()
        for (const { row, sourceContent } of preparedPosts) {
            const id = input.newId()
            postIds.set(row.id, id)
            const createdAt = row.created_at ?? input.now()
            const deletedAt = row.deleted_at ?? null
            await input.database.sql
                .statement(
                    `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at", "deleted_at", "deleted_by_actor_id")
                    values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
                )
                .run(
                    id,
                    projectId,
                    row.title ?? null,
                    sourceContent,
                    row.source_revision ?? 1,
                    actorId,
                    createdAt,
                    row.updated_at ?? createdAt,
                    deletedAt,
                    deletedAt === null ? null : actorId
                )
            counts.posts = (counts.posts ?? 0) + 1
        }

        for (const row of postTagRows) {
            const postId = postIds.get(row.post_id)
            const tagId = tagIds.get(row.tag_id)
            if (postId === undefined || tagId === undefined) continue
            await input.database.sql
                .statement(
                    `insert into "post_tags" ("project_id", "post_id", "tag_id", "created_at") values (?1, ?2, ?3, ?4)`
                )
                .run(projectId, postId, tagId, row.created_at ?? input.now())
            counts.postTags = (counts.postTags ?? 0) + 1
        }

        // Sources come back as new sources of the new project. An address source
        // starts a fresh reading; a note or a sent file keeps its words; a library
        // file keeps the words read from its exported media. "Ours" is said again
        // by the person importing, who becomes the new project's owner and could
        // set it source by source: the archive says it was theirs, the import
        // stamps it with the importer and the import time, never the archive's.
        const sourceStore = createProjectSourceStore(input.database)
        for (const prepared of preparedSources) {
            if (prepared.action !== 'create') continue
            const created = await sourceStore.create({
                id: input.newId(),
                projectId,
                kind: prepared.row.kind,
                name: prepared.row.name.trim(),
                autoNamed: prepared.row.auto_named === true || prepared.row.auto_named === 1,
                address: prepared.address,
                ...(prepared.noteText === undefined ? {} : { noteText: prepared.noteText }),
                ...(prepared.fileDocuments === undefined
                    ? {}
                    : {
                          fileDocuments: prepared.fileDocuments,
                          filePartial: prepared.filePartial ?? false,
                      }),
                createdByActorId: actorId,
                now: input.now(),
            })
            if (prepared.ours)
                await sourceStore.setOurs(projectId, created.id, {
                    actorId,
                    at: input.now(),
                })
            counts.sources = (counts.sources ?? 0) + 1
        }

        // Methods in use come back kept. A built-in method is recreated from its
        // identifier alone, with its words from this installation's code; an own
        // method keeps its words, portraits and trial texts.
        const methodsStore = createProjectMethodsStore(input.database)
        for (const prepared of preparedMethods) {
            const createdAt = prepared.row.created_at ?? input.now()
            if ('builtinKey' in prepared) {
                await methodsStore.add({
                    id: input.newId(),
                    projectId,
                    key: prepared.builtinKey,
                    origin: 'postdot',
                    name: '',
                    serves: libraryServes[prepared.builtinKey],
                    lines: [],
                    state: 'kept',
                    portraits: [],
                    trial: null,
                    createdBy: input.userId,
                    decidedBy: input.userId,
                    createdAt,
                })
            } else {
                await methodsStore.add({
                    id: input.newId(),
                    projectId,
                    key: null,
                    origin: prepared.own.origin,
                    name: prepared.own.name,
                    serves: prepared.own.serves,
                    lines: prepared.own.lines,
                    state: 'kept',
                    portraits: prepared.own.portraits,
                    trial: prepared.own.trial,
                    createdBy: input.userId,
                    decidedBy: input.userId,
                    createdAt,
                })
            }
            counts.methods = (counts.methods ?? 0) + 1
        }

        // Guidelines come back as the new project's rules. Their channels, their
        // conversation and their keepers belong to the exporting installation and
        // stay behind; a post they come from is named by its new id.
        const guidelineStore = createProjectGuidelineStore(input.database)
        for (const prepared of preparedGuidelines) {
            const createdAt = prepared.row.created_at ?? input.now()
            await guidelineStore.save({
                id: input.newId(),
                projectId,
                topic: prepared.row.topic as ProjectGuidelineTopic,
                statement: prepared.statement,
                channelIds: null,
                source: prepared.row.source,
                sourceRef: null,
                basisMessageId: null,
                basis: prepared.row.basis ?? null,
                origins: prepared.origins.map(origin => ({
                    ...origin,
                    postId: origin.postId === null ? null : (postIds.get(origin.postId) ?? null),
                    publicationId: null,
                })),
                createdBy: input.userId,
                updatedBy: input.userId,
                revision: prepared.row.revision ?? 1,
                createdAt,
                updatedAt: prepared.row.updated_at ?? createdAt,
            })
            counts.guidelines = (counts.guidelines ?? 0) + 1
        }

        return { projectId, counts, skipped }
    })

    return runImport()
}
