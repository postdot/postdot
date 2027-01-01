import { isIP } from 'node:net'

import {
    checkProjectGuidelineStatement,
    collectionEntryName,
    libraryMethodKeys,
    looksLikeAssistantMemoryCredential,
    mediaEntryName,
    methodLineMax,
    methodLinesMax,
    methodLinesMin,
    methodNameMax,
    methodServesMax,
    normalizeAssistantMemoryText,
    projectArchiveCollections,
    projectArchiveFormat,
    projectArchiveImportedCollections,
    projectArchiveLimits,
    projectArchiveSchemaVersion,
    projectGuidelineTopics,
    projectMethodsMax,
    projectSourceLimits,
    ProjectArchiveVersionError,
    readSourceAddress,
    readingNetworks,
    unsupportedSocialSource,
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
    type LibraryMethodKey,
    type MethodPortrait,
    type MethodTrial,
    type ProjectArchiveCollection,
    type ProjectArchiveGuidelineRow,
    type ProjectArchiveImportResult,
    type ProjectArchiveManifest,
    type ProjectArchiveMethodRow,
    type ProjectArchivePostRow,
    type ProjectArchiveProjectDocument,
    type ProjectArchiveSourceRow,
    type ProjectGuidelineOrigin,
    type ProjectGuidelineTopic,
    type ProjectMethodOrigin,
    type ReadingFigures,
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
import { readFileText } from '../sources/file-reader'
import { normalizePublicSourceUrl } from '../sources/source-http'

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

/**
 * An archive is a file anybody can write, so what it claims about a source's
 * address is checked the way adding one by hand checks it, without the network:
 * the shared address rule, public-address normalization, and a syntactic refusal
 * of private and loopback hosts. A hostname that resolves somewhere private is
 * refused again by the reading runtime on every refresh, as when added by hand.
 */
function isPrivateSourceHost(hostname: string): boolean {
    const host = hostname
        .toLowerCase()
        .replace(/\.+$/u, '')
        .replace(/^\[|\]$/gu, '')
    if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.home') ||
        host.endsWith('.lan') ||
        host.endsWith('.corp')
    )
        return true
    const family = isIP(host)
    if (family === 0) return false
    if (family === 6) {
        return (
            host === '::' ||
            host === '::1' ||
            host.startsWith('fe8') ||
            host.startsWith('fe9') ||
            host.startsWith('fea') ||
            host.startsWith('feb') ||
            host.startsWith('fc') ||
            host.startsWith('fd')
        )
    }
    const parts = host.split('.').map(part => Number(part))
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part))) return true
    const [a, b, c] = parts as [number, number, number, number]
    return (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 100 && b >= 64 && b <= 127) ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 0 && (c === 0 || c === 2)) ||
        (a === 192 && b === 88 && c === 99) ||
        (a === 192 && b === 168) ||
        (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
        (a === 203 && b === 0 && c === 113) ||
        a >= 224
    )
}

function preparedSourceAddress(
    kind: ProjectArchiveSourceRow['kind'],
    address: string,
    path: string,
    issues: ValidationIssue[]
): string | null {
    const reject = (message: string): null => {
        issues.push(domainIssue(path, 'archive.source_address_invalid', message))
        return null
    }
    const found = readSourceAddress(address)
    if (found === null) return reject('The source address is not a public web address')
    if (kind === 'repository' && found.kind !== 'repository')
        return reject('The source address is not a repository address')
    if (kind !== 'repository' && found.kind !== 'web')
        return reject('The source address is not a web address')
    let url: URL
    try {
        url = normalizePublicSourceUrl(
            found.kind === 'repository' ? found.address : (found.page ?? found.site)
        )
    } catch {
        return reject('The source address is not a public web address')
    }
    if (isPrivateSourceHost(url.hostname))
        return reject('The source address is not a public web address')
    if (unsupportedSocialSource(url.hostname) !== null)
        return reject('The source address points at a social profile')
    return url.href
}

type PreparedSource =
    | {
          readonly action: 'create'
          readonly row: ProjectArchiveSourceRow
          readonly address: string | null
          readonly noteText?: string
          readonly fileText?: string
          readonly ours: boolean
      }
    | { readonly action: 'private' }
    | { readonly action: 'unavailable' }

type PreparedMethod =
    | {
          readonly builtinKey: LibraryMethodKey
          readonly row: ProjectArchiveMethodRow
      }
    | {
          readonly own: {
              readonly origin: ProjectMethodOrigin
              readonly name: string
              readonly serves: string
              readonly lines: string[]
              readonly portraits: MethodPortrait[]
              readonly trial: MethodTrial | null
          }
          readonly row: ProjectArchiveMethodRow
      }

interface PreparedGuideline {
    readonly row: ProjectArchiveGuidelineRow
    readonly statement: string
    readonly origins: readonly ProjectGuidelineOrigin[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const boundedText = (value: unknown, max: number): string | null =>
    typeof value === 'string' && value.length <= max ? value : null

const nullableIntAtLeast = (value: unknown, minimum: number): number | null | undefined => {
    if (value === null || value === undefined) return null
    return typeof value === 'number' && Number.isInteger(value) && value >= minimum
        ? value
        : undefined
}

/** What was read of an account, rebuilt field by field: nothing unexamined is kept. */
function preparedFigures(value: unknown): ReadingFigures | null {
    if (!isRecord(value)) return null
    const posts = value.posts
    if (typeof posts !== 'number' || !Number.isInteger(posts) || posts < 0) return null
    const from = nullableIntAtLeast(value.from, 0)
    const to = nullableIntAtLeast(value.to, 0)
    const silentSince = nullableIntAtLeast(value.silentSince, 0)
    if (from === undefined || to === undefined || silentSince === undefined) return null
    const kinds: ReadingFigures['kinds'] = []
    if (value.kinds !== undefined) {
        if (!Array.isArray(value.kinds) || value.kinds.length > 5) return null
        for (const kind of value.kinds) {
            if (!isRecord(kind)) return null
            if (
                kind.kind !== 'video' &&
                kind.kind !== 'image' &&
                kind.kind !== 'link' &&
                kind.kind !== 'quote' &&
                kind.kind !== 'text'
            )
                return null
            if (typeof kind.posts !== 'number' || !Number.isInteger(kind.posts) || kind.posts < 0)
                return null
            if (
                kind.average !== null &&
                kind.average !== undefined &&
                !(typeof kind.average === 'number' && Number.isFinite(kind.average))
            )
                return null
            kinds.push({
                kind: kind.kind,
                posts: kind.posts,
                average:
                    typeof kind.average === 'number' && Number.isFinite(kind.average)
                        ? kind.average
                        : null,
            })
        }
    }
    const perWeek =
        Array.isArray(value.perWeek) &&
        value.perWeek.every(entry => typeof entry === 'number' && Number.isFinite(entry))
            ? (value.perWeek as number[])
            : null
    return {
        posts,
        from,
        to,
        perWeek,
        silentSince,
        measure: value.measure === 'likes' ? 'likes' : null,
        kinds,
    }
}

function preparedPortraits(
    row: ProjectArchiveMethodRow,
    path: string,
    issues: ValidationIssue[]
): MethodPortrait[] {
    const reject = (): MethodPortrait[] => {
        issues.push(
            domainIssue(
                path,
                'archive.method_portraits_invalid',
                'The method portraits are not valid'
            )
        )
        return []
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(row.portraits ?? '[]')
    } catch {
        return reject()
    }
    if (!Array.isArray(parsed) || parsed.length > 50) return reject()
    const portraits: MethodPortrait[] = []
    for (const item of parsed) {
        if (!isRecord(item)) return reject()
        const id = boundedText(item.id, 1_000)
        const name = boundedText(item.name, 1_000)
        const does = boundedText(item.does, 400)
        const sounds = boundedText(item.sounds, 400)
        const never = boundedText(item.never, 400)
        const unsure = boundedText(item.unsure, 400)
        const place =
            item.place === null || item.place === undefined ? null : boundedText(item.place, 2_000)
        const url =
            item.url === null || item.url === undefined ? null : boundedText(item.url, 2_000)
        const readAt = nullableIntAtLeast(item.readAt, 0)
        const figures = preparedFigures(item.figures)
        if (
            id === null ||
            id === '' ||
            name === null ||
            name === '' ||
            does === null ||
            sounds === null ||
            never === null ||
            unsure === null ||
            place === undefined ||
            url === undefined ||
            readAt === null ||
            readAt === undefined ||
            figures === null ||
            !(readingNetworks as readonly string[]).includes(String(item.network))
        )
            return reject()
        const moments: MethodPortrait['moments'] = []
        if (item.moments !== undefined) {
            if (!Array.isArray(item.moments) || item.moments.length > 10) return reject()
            for (const moment of item.moments) {
                if (!isRecord(moment)) return reject()
                const shows = boundedText(moment.shows, 1_000)
                const excerpt = boundedText(moment.excerpt, 1_000)
                const momentUrl =
                    moment.url === null || moment.url === undefined
                        ? null
                        : boundedText(moment.url, 2_000)
                const at = nullableIntAtLeast(moment.at, 0)
                if (
                    shows === null ||
                    excerpt === null ||
                    momentUrl === undefined ||
                    at === undefined
                )
                    return reject()
                moments.push({ shows, excerpt, url: momentUrl, at })
            }
        }
        portraits.push({
            id,
            name,
            network: item.network as MethodPortrait['network'],
            place,
            url,
            readAt,
            figures,
            does,
            sounds,
            never,
            unsure,
            moments,
        })
    }
    return portraits
}

function preparedTrial(
    row: ProjectArchiveMethodRow,
    path: string,
    issues: ValidationIssue[]
): MethodTrial | null {
    if (row.trial === null || row.trial === undefined) return null
    const reject = (): null => {
        issues.push(
            domainIssue(path, 'archive.method_trial_invalid', 'The method trial is not valid')
        )
        return null
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(row.trial)
    } catch {
        return reject()
    }
    if (!isRecord(parsed)) return reject()
    const without = boundedText(parsed.without, 10_000)
    const withText = boundedText(parsed.with, 10_000)
    if (without === null || withText === null) return reject()
    // The trial's post versions belong to the exporting installation; the texts travel.
    return { without, with: withText, versionsId: null }
}

function preparedOrigins(row: ProjectArchiveGuidelineRow): ProjectGuidelineOrigin[] {
    if (row.origins === null || row.origins === undefined) return []
    let parsed: unknown
    try {
        parsed = JSON.parse(row.origins)
    } catch {
        return []
    }
    if (!Array.isArray(parsed)) return []
    const origins: ProjectGuidelineOrigin[] = []
    for (const item of parsed.slice(0, 50)) {
        if (!isRecord(item)) continue
        const title = boundedText(item.title, 10_000)
        const way = boundedText(item.way, 1_000)
        const at = nullableIntAtLeast(item.at, 0)
        if (title === null || way === null || at === null || at === undefined) continue
        origins.push({
            postId: typeof item.postId === 'string' ? item.postId : null,
            publicationId: typeof item.publicationId === 'string' ? item.publicationId : null,
            title,
            way,
            at,
        })
    }
    return origins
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

    // Sources, methods and guidelines are checked the way adding them by hand
    // checks them: the same ceilings, the same address rule, the same words
    // rules. What the archive legitimately cannot recreate (a private source, a
    // library file whose media entry is absent) is skipped and named in the
    // result; what no hand would be allowed to write refuses the whole archive.
    const preparedSources: PreparedSource[] = []
    let skippedPrivateSources = false
    let skippedUnavailableSources = false
    if (sourceRows.length > projectSourceLimits.maxSourcesPerProject)
        issues.push(
            domainIssue(
                '/sources',
                'archive.too_many_sources',
                'The archive carries more sources than a project may hold'
            )
        )
    const mediaAssetById = new Map(mediaAssetRows.map(row => [row.id, row]))
    const seenSourceIds = new Set<string>()
    const seenSourceAddresses = new Set<string>()
    const seenSourceMedia = new Set<string>()
    for (const [index, row] of sourceRows.entries()) {
        const path = `/sources/${index}`
        if (seenSourceIds.has(row.id))
            issues.push(
                domainIssue(`${path}/id`, 'archive.duplicate_source', 'The source id is repeated')
            )
        seenSourceIds.add(row.id)
        const isPrivate = row.private === true || row.private === 1
        if (isPrivate) {
            // Listed by name only: its address and words belong to a connection
            // this installation does not have, so it is not recreated here.
            preparedSources.push({ action: 'private' })
            skippedPrivateSources = true
            continue
        }
        if (row.name.trim() === '') {
            issues.push(
                domainIssue(`${path}/name`, 'archive.source_name_invalid', 'The source has no name')
            )
            preparedSources.push({ action: 'unavailable' })
            continue
        }
        const ours = row.ours_at !== null && row.ours_at !== undefined
        if (row.kind === 'site' || row.kind === 'page' || row.kind === 'repository') {
            if (row.address === null || row.address === undefined || row.address === '') {
                issues.push(
                    domainIssue(
                        `${path}/address`,
                        'archive.source_address_invalid',
                        'The source has no address'
                    )
                )
                preparedSources.push({ action: 'unavailable' })
                continue
            }
            const address = preparedSourceAddress(row.kind, row.address, `${path}/address`, issues)
            if (address === null) {
                preparedSources.push({ action: 'unavailable' })
                continue
            }
            const key = `${row.kind}:${address}`
            if (seenSourceAddresses.has(key))
                issues.push(
                    domainIssue(
                        `${path}/address`,
                        'archive.duplicate_source_address',
                        'The source address is repeated'
                    )
                )
            seenSourceAddresses.add(key)
            preparedSources.push({ action: 'create', row, address, ours })
            continue
        }
        if (row.kind === 'note') {
            if (row.note_text === null || row.note_text === undefined) {
                // An archive written before notes carried their words: the note
                // cannot come back, and the result says so.
                preparedSources.push({ action: 'unavailable' })
                skippedUnavailableSources = true
                continue
            }
            if (row.note_text.trim() === '') {
                issues.push(
                    domainIssue(`${path}/note_text`, 'archive.note_empty', 'The note has no words')
                )
                preparedSources.push({ action: 'unavailable' })
                continue
            }
            if (row.note_text.length > projectSourceLimits.maxNoteChars) {
                issues.push(
                    domainIssue(
                        `${path}/note_text`,
                        'archive.note_too_large',
                        'The note is longer than a note may be'
                    )
                )
                preparedSources.push({ action: 'unavailable' })
                continue
            }
            preparedSources.push({
                action: 'create',
                row,
                address: null,
                noteText: row.note_text,
                ours,
            })
            continue
        }
        // A file: by its words when it was sent with the source, or by reference
        // to the exported media when it lives in the library.
        if (row.media_asset_id !== null && row.media_asset_id !== undefined) {
            if (seenSourceMedia.has(row.media_asset_id))
                issues.push(
                    domainIssue(
                        `${path}/media_asset_id`,
                        'archive.duplicate_source_media',
                        'The file is repeated'
                    )
                )
            seenSourceMedia.add(row.media_asset_id)
            const asset = mediaAssetById.get(row.media_asset_id)
            const entry = entries.find(candidate =>
                candidate.name.startsWith(`media/${row.media_asset_id}/`)
            )
            if (entry === undefined || entry.bytes.length > projectSourceLimits.maxFileBytes) {
                preparedSources.push({ action: 'unavailable' })
                skippedUnavailableSources = true
                continue
            }
            try {
                // An export names the entry by the asset's file name; the media
                // row itself is not a collection an archive carries.
                const filename =
                    asset?.original_filename ?? entry.name.slice(entry.name.lastIndexOf('/') + 1)
                const text = await readFileText(filename, '', entry.bytes)
                preparedSources.push({
                    action: 'create',
                    row,
                    address: null,
                    fileText: text.slice(0, projectSourceLimits.maxCharsPerSource),
                    ours,
                })
            } catch {
                preparedSources.push({ action: 'unavailable' })
                skippedUnavailableSources = true
            }
            continue
        }
        if (row.file_text === null || row.file_text === undefined) {
            preparedSources.push({ action: 'unavailable' })
            skippedUnavailableSources = true
            continue
        }
        if (row.file_text.trim() === '') {
            issues.push(
                domainIssue(`${path}/file_text`, 'archive.file_empty', 'The file has no words')
            )
            preparedSources.push({ action: 'unavailable' })
            continue
        }
        if (row.file_text.length > projectSourceLimits.maxCharsPerSource) {
            issues.push(
                domainIssue(
                    `${path}/file_text`,
                    'archive.file_too_large',
                    'The file is longer than a file source may hold'
                )
            )
            preparedSources.push({ action: 'unavailable' })
            continue
        }
        preparedSources.push({
            action: 'create',
            row,
            address: null,
            fileText: row.file_text,
            ours,
        })
    }

    const preparedMethods: PreparedMethod[] = []
    let skippedMethods = false
    const seenMethodIds = new Set<string>()
    const seenBuiltinKeys = new Set<string>()
    let keptMethods = 0
    for (const [index, row] of methodRows.entries()) {
        const path = `/methods/${index}`
        if (seenMethodIds.has(row.id))
            issues.push(
                domainIssue(`${path}/id`, 'archive.duplicate_method', 'The method id is repeated')
            )
        seenMethodIds.add(row.id)
        if (row.state !== undefined && row.state !== 'kept') {
            // Only the methods in use travel; the rest is the exporting
            // installation's working, left behind and named in the result.
            skippedMethods = true
            continue
        }
        keptMethods += 1
        if (row.key !== null && row.key !== undefined) {
            if (!(libraryMethodKeys as readonly string[]).includes(row.key))
                issues.push(
                    domainIssue(
                        `${path}/key`,
                        'archive.unknown_method',
                        'The archive names a built-in method this installation does not know'
                    )
                )
            if (row.origin !== 'postdot')
                issues.push(
                    domainIssue(
                        `${path}/origin`,
                        'archive.method_inconsistent',
                        'A built-in method must be one of ours'
                    )
                )
            if (seenBuiltinKeys.has(row.key))
                issues.push(
                    domainIssue(
                        `${path}/key`,
                        'archive.duplicate_method',
                        'The built-in method is repeated'
                    )
                )
            seenBuiltinKeys.add(row.key)
            preparedMethods.push({
                builtinKey: row.key as LibraryMethodKey,
                row,
            })
            continue
        }
        if (row.origin === 'postdot') {
            issues.push(
                domainIssue(
                    `${path}/key`,
                    'archive.method_inconsistent',
                    'A built-in method names no identifier'
                )
            )
            continue
        }
        const clean = (value: string) =>
            normalizeAssistantMemoryText(value.replace(/^\s*(?:[-•*]|\d+[.)])\s+/u, ''))
        const name = clean(row.name)
        const serves = clean(row.serves).slice(0, methodServesMax)
        let lines: string[] = []
        try {
            const parsed: unknown = JSON.parse(row.lines)
            if (Array.isArray(parsed) && parsed.every(line => typeof line === 'string'))
                lines = (parsed as string[]).map(line => clean(line))
            else
                issues.push(
                    domainIssue(
                        `${path}/lines`,
                        'archive.method_lines_invalid',
                        'The method lines are not words'
                    )
                )
        } catch {
            issues.push(
                domainIssue(
                    `${path}/lines`,
                    'archive.method_lines_invalid',
                    'The method lines are not words'
                )
            )
        }
        if (name === '' || [...name].length > methodNameMax)
            issues.push(
                domainIssue(
                    `${path}/name`,
                    'archive.method_name_invalid',
                    'The method name is not usable'
                )
            )
        if (lines.length < methodLinesMin || lines.length > methodLinesMax)
            issues.push(
                domainIssue(
                    `${path}/lines`,
                    'archive.method_lines_invalid',
                    'The method does not hold the lines a method may hold'
                )
            )
        if (lines.some(line => line === '' || [...line].length > methodLineMax))
            issues.push(
                domainIssue(
                    `${path}/lines`,
                    'archive.method_lines_invalid',
                    'A method line is empty or too long'
                )
            )
        if ([name, serves, ...lines].some(line => looksLikeAssistantMemoryCredential(line)))
            issues.push(
                domainIssue(
                    `${path}/lines`,
                    'archive.method_credential',
                    'The method cannot hold a password, a key or a token'
                )
            )
        const portraits = preparedPortraits(row, `${path}/portraits`, issues)
        const trial = preparedTrial(row, `${path}/trial`, issues)
        preparedMethods.push({
            own: { origin: row.origin, name, serves, lines, portraits, trial },
            row,
        })
    }
    if (keptMethods > projectMethodsMax)
        issues.push(
            domainIssue(
                '/methods',
                'archive.too_many_methods',
                'The archive carries more methods in use than a project may hold'
            )
        )

    const limits = await createProjectGuidelineStore(input.database).limits()
    const preparedGuidelines: PreparedGuideline[] = []
    const seenGuidelineIds = new Set<string>()
    let guidelineCharacters = 0
    for (const [index, row] of guidelineRows.entries()) {
        const path = `/guidelines/${index}`
        if (seenGuidelineIds.has(row.id))
            issues.push(
                domainIssue(
                    `${path}/id`,
                    'archive.duplicate_guideline',
                    'The guideline id is repeated'
                )
            )
        seenGuidelineIds.add(row.id)
        if (!(projectGuidelineTopics as readonly string[]).includes(row.topic))
            issues.push(
                domainIssue(
                    `${path}/topic`,
                    'archive.guideline_topic_unknown',
                    'The guideline topic is not known here'
                )
            )
        const checked = checkProjectGuidelineStatement(row.statement)
        if (!checked.ok)
            issues.push(
                domainIssue(
                    `${path}/statement`,
                    'archive.guideline_statement_invalid',
                    'The guideline statement cannot be kept'
                )
            )
        const statement = checked.ok ? checked.statement : row.statement
        guidelineCharacters += [...statement].length
        preparedGuidelines.push({ row, statement, origins: preparedOrigins(row) })
    }
    if (preparedGuidelines.length > limits.maxEntries)
        issues.push(
            domainIssue(
                '/guidelines',
                'archive.too_many_guidelines',
                'The archive carries more guidelines than this installation allows'
            )
        )
    if (guidelineCharacters > limits.maxCharacters)
        issues.push(
            domainIssue(
                '/guidelines',
                'archive.guidelines_too_long',
                'The archive guidelines are longer than this installation allows'
            )
        )

    if (issues.length > 0) throw invalidArchive(issues)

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

    if (skippedPrivateSources) skipped.push('sourcesPrivate')
    if (skippedUnavailableSources) skipped.push('sources')
    if (skippedMethods) skipped.push('methods')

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
                ...(prepared.fileText === undefined ? {} : { fileText: prepared.fileText }),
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
