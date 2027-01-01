import {
    checkProjectGuidelineStatement,
    libraryMethodKeys,
    projectGuidelineTopics,
    projectMethodsMax,
    projectSourceLimits,
    readSourceAddress,
    readingNetworks,
    unsupportedSocialSource,
    type LibraryMethodKey,
    type MethodPortrait,
    type MethodTrial,
    type ProjectArchiveGuidelineRow,
    type ProjectArchiveMediaAssetRow,
    type ProjectArchiveMethodRow,
    type ProjectArchiveSourceRow,
    type ProjectGuidelineOrigin,
    type ProjectGuidelineTopic,
    type ProjectMethodOrigin,
    type ValidationIssue,
} from '@postdot/core'
import { isLocalOrPrivateHost } from '@postdot/core/server-url'

import { checkMethodText } from '../methods/methods'
import {
    readFileDocuments,
    splitFileTextDocuments,
    type FileDocumentPart,
} from '../sources/file-reader'
import { normalizePublicSourceUrl } from '../sources/source-http'

/**
 * What an archive's sources, methods and guidelines may become in a new project.
 *
 * An honest archive is never refused whole for these collections: another
 * installation may be newer, older, or configured with other limits. Only a
 * malformed structure refuses the archive (the caller joins the returned
 * `issues`: wrong types were already refused by the row schemas, repeated ids
 * are refused here). Everything else that cannot come back is left out here
 * and named by the caller through its skipped list, keeping the first rows in
 * archive order when a limit is passed.
 */

export type PreparedSource =
    | {
          readonly action: 'create'
          readonly row: ProjectArchiveSourceRow
          readonly address: string | null
          readonly noteText?: string
          readonly fileDocuments?: readonly FileDocumentPart[]
          readonly filePartial?: boolean
          readonly ours: boolean
      }
    | { readonly action: 'private' }
    | { readonly action: 'unavailable' }

export type PreparedMethod =
    | { readonly builtinKey: LibraryMethodKey; readonly row: ProjectArchiveMethodRow }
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

export interface PreparedGuideline {
    readonly row: ProjectArchiveGuidelineRow
    readonly statement: string
    readonly origins: readonly ProjectGuidelineOrigin[]
}

export interface PreparedArchiveReading {
    readonly sources: PreparedSource[]
    readonly methods: PreparedMethod[]
    readonly guidelines: PreparedGuideline[]
    readonly skippedPrivateSources: boolean
    readonly skippedSources: boolean
    readonly skippedMethods: boolean
    readonly skippedGuidelines: boolean
    /** Repeated ids only: the one structural refusal left to the caller. */
    readonly issues: ValidationIssue[]
}

interface ArchiveEntry {
    readonly name: string
    readonly bytes: Uint8Array
}

const issue = (path: string, code: string, message: string): ValidationIssue => ({
    path,
    code,
    message,
    severity: 'error',
    source: 'domain',
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const boundedText = (value: unknown, max: number): string | null =>
    typeof value === 'string' && value.length <= max ? value : null

const intAtLeast = (value: unknown, minimum: number): boolean =>
    typeof value === 'number' && Number.isInteger(value) && value >= minimum

/**
 * An address that may be read again, or null while it may not: the shared
 * address rule every screen uses, public-address normalization, no social
 * profile, and no local or private host. Import does no network resolution;
 * the reading runtime checks the resolved addresses again on every refresh,
 * as it does for sources added by hand.
 */
function readableAddress(kind: ProjectArchiveSourceRow['kind'], address: string): string | null {
    const found = readSourceAddress(address)
    if (found === null) return null
    if (kind === 'repository' && found.kind !== 'repository') return null
    if (kind !== 'repository' && found.kind !== 'web') return null
    let url: URL
    try {
        url = normalizePublicSourceUrl(
            found.kind === 'repository' ? found.address : (found.page ?? found.site)
        )
    } catch {
        return null
    }
    if (isLocalOrPrivateHost(url.origin)) return null
    if (unsupportedSocialSource(url.hostname) !== null) return null
    return url.href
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
        if (title === null || way === null || !intAtLeast(item.at, 0)) continue
        origins.push({
            postId: typeof item.postId === 'string' ? item.postId : null,
            publicationId: typeof item.publicationId === 'string' ? item.publicationId : null,
            title,
            way,
            at: item.at as number,
        })
    }
    return origins
}

const portraitTextMax = 400

/** Shown as a link later: nothing but a web address may come from a file. */
const webAddress = (value: unknown): boolean =>
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.length <= 2_000 && /^https?:\/\//iu.test(value))

function figuresRead(value: unknown): boolean {
    if (!isRecord(value) || !intAtLeast(value.posts, 0)) return false
    for (const key of ['from', 'to', 'silentSince'] as const) {
        const field = value[key]
        if (field !== null && field !== undefined && !intAtLeast(field, 0)) return false
    }
    if (
        value.perWeek !== null &&
        value.perWeek !== undefined &&
        (!Array.isArray(value.perWeek) ||
            !value.perWeek.every(entry => typeof entry === 'number' && Number.isFinite(entry)))
    )
        return false
    if (value.measure !== null && value.measure !== undefined && value.measure !== 'likes')
        return false
    if (value.kinds !== undefined) {
        if (!Array.isArray(value.kinds) || value.kinds.length > 5) return false
        for (const kind of value.kinds) {
            if (!isRecord(kind)) return false
            if (!['video', 'image', 'link', 'quote', 'text'].includes(String(kind.kind)))
                return false
            if (!intAtLeast(kind.posts, 0)) return false
            if (
                kind.average !== null &&
                kind.average !== undefined &&
                !(typeof kind.average === 'number' && Number.isFinite(kind.average))
            )
                return false
        }
    }
    return true
}

/** Portraits as written, or none when they do not read: the method still comes back. */
function preparedPortraits(row: ProjectArchiveMethodRow): {
    readonly portraits: MethodPortrait[]
    readonly dropped: boolean
} {
    let parsed: unknown
    try {
        parsed = JSON.parse(row.portraits ?? '[]')
    } catch {
        return { portraits: [], dropped: true }
    }
    if (!Array.isArray(parsed) || parsed.length > 50) return { portraits: [], dropped: true }
    for (const item of parsed) {
        if (!isRecord(item)) return { portraits: [], dropped: true }
        const texts = [item.does, item.sounds, item.never, item.unsure].every(
            value => boundedText(value, portraitTextMax) !== null
        )
        const momentsRead =
            item.moments === undefined ||
            (Array.isArray(item.moments) &&
                item.moments.length <= 10 &&
                item.moments.every(
                    moment =>
                        isRecord(moment) &&
                        boundedText(moment.shows, 1_000) !== null &&
                        boundedText(moment.excerpt, 1_000) !== null &&
                        webAddress(moment.url) &&
                        (moment.at === null || moment.at === undefined || intAtLeast(moment.at, 0))
                ))
        if (
            boundedText(item.id, 1_000) === null ||
            boundedText(item.id, 1_000) === '' ||
            boundedText(item.name, 1_000) === null ||
            boundedText(item.name, 1_000) === '' ||
            !texts ||
            !momentsRead ||
            !figuresRead(item.figures) ||
            !intAtLeast(item.readAt, 0) ||
            !(readingNetworks as readonly string[]).includes(String(item.network)) ||
            (item.place !== null &&
                item.place !== undefined &&
                boundedText(item.place, 2_000) === null) ||
            !webAddress(item.url)
        )
            return { portraits: [], dropped: true }
    }
    return { portraits: parsed as MethodPortrait[], dropped: false }
}

/** The trial's two texts, or none when they do not read. Its versions stay behind. */
function preparedTrial(row: ProjectArchiveMethodRow): {
    readonly trial: MethodTrial | null
    readonly dropped: boolean
} {
    if (row.trial === null || row.trial === undefined) return { trial: null, dropped: false }
    try {
        const parsed: unknown = JSON.parse(row.trial)
        if (!isRecord(parsed)) throw new Error('trial')
        const without = boundedText(parsed.without, 10_000)
        const withText = boundedText(parsed.with, 10_000)
        if (without === null || withText === null) throw new Error('trial')
        return { trial: { without, with: withText, versionsId: null }, dropped: false }
    } catch {
        return { trial: null, dropped: true }
    }
}

export async function prepareArchiveReading(input: {
    readonly sourceRows: readonly ProjectArchiveSourceRow[]
    readonly methodRows: readonly ProjectArchiveMethodRow[]
    readonly guidelineRows: readonly ProjectArchiveGuidelineRow[]
    readonly mediaAssetRows: readonly ProjectArchiveMediaAssetRow[]
    readonly entries: readonly ArchiveEntry[]
    readonly guidelineLimits: {
        readonly maxEntries: number
        readonly maxCharacters: number
    }
}): Promise<PreparedArchiveReading> {
    const issues: ValidationIssue[] = []
    let skippedPrivateSources = false
    let skippedSources = false
    let skippedMethods = false
    let skippedGuidelines = false

    const sources: PreparedSource[] = []
    const seenSourceIds = new Set<string>()
    const seenSourceAddresses = new Set<string>()
    const seenSourceMedia = new Set<string>()
    const mediaAssetById = new Map(input.mediaAssetRows.map(row => [row.id, row]))
    for (const [index, row] of input.sourceRows.entries()) {
        if (seenSourceIds.has(row.id)) {
            issues.push(
                issue(
                    `/sources/${index}/id`,
                    'archive.duplicate_source',
                    'The source id is repeated'
                )
            )
            continue
        }
        seenSourceIds.add(row.id)
        const unavailable = (): void => {
            sources.push({ action: 'unavailable' })
            skippedSources = true
        }
        if (index >= projectSourceLimits.maxSourcesPerProject) {
            unavailable()
            continue
        }
        // Listed by name only: its address and words belong to a connection
        // this installation does not have, so it is not recreated here.
        if (row.private === true || row.private === 1) {
            sources.push({ action: 'private' })
            skippedPrivateSources = true
            continue
        }
        if (row.name.trim() === '') {
            unavailable()
            continue
        }
        const ours = row.ours_at !== null && row.ours_at !== undefined
        if (row.kind === 'site' || row.kind === 'page' || row.kind === 'repository') {
            const address =
                row.address === null || row.address === undefined || row.address === ''
                    ? null
                    : readableAddress(row.kind, row.address)
            const key = address === null ? null : `${row.kind}:${address}`
            if (address === null || key === null || seenSourceAddresses.has(key)) {
                unavailable()
                continue
            }
            seenSourceAddresses.add(key)
            sources.push({ action: 'create', row, address, ours })
            continue
        }
        if (row.kind === 'note') {
            const text = row.note_text
            if (
                text === null ||
                text === undefined ||
                text.trim() === '' ||
                text.length > projectSourceLimits.maxNoteChars
            ) {
                unavailable()
                continue
            }
            sources.push({ action: 'create', row, address: null, noteText: text, ours })
            continue
        }
        if (row.media_asset_id !== null && row.media_asset_id !== undefined) {
            if (seenSourceMedia.has(row.media_asset_id)) {
                unavailable()
                continue
            }
            seenSourceMedia.add(row.media_asset_id)
            const entry = input.entries.find(candidate =>
                candidate.name.startsWith(`media/${row.media_asset_id}/`)
            )
            if (entry === undefined || entry.bytes.length > projectSourceLimits.maxFileBytes) {
                unavailable()
                continue
            }
            try {
                // An export names the entry by the asset's file name; the media
                // row itself is not a collection an archive carries.
                const asset = mediaAssetById.get(row.media_asset_id)
                const filename =
                    asset?.original_filename ?? entry.name.slice(entry.name.lastIndexOf('/') + 1)
                const read = await readFileDocuments(
                    filename,
                    '',
                    entry.bytes,
                    projectSourceLimits,
                    {
                        path: filename,
                        title: filename,
                    }
                )
                sources.push({
                    action: 'create',
                    row,
                    address: null,
                    fileDocuments: read.documents,
                    filePartial: read.partial,
                    ours,
                })
            } catch {
                unavailable()
            }
            continue
        }
        const fileText = row.file_text
        if (
            fileText === null ||
            fileText === undefined ||
            fileText.trim() === '' ||
            fileText.length > projectSourceLimits.maxCharsPerSource
        ) {
            unavailable()
            continue
        }
        try {
            const read = splitFileTextDocuments(fileText, row.name, projectSourceLimits, {
                path: 'file.md',
                title: row.name.trim(),
            })
            if (read.documents.length === 0) {
                unavailable()
                continue
            }
            sources.push({
                action: 'create',
                row,
                address: null,
                fileDocuments: read.documents,
                filePartial: read.partial,
                ours,
            })
        } catch {
            unavailable()
        }
    }

    const methods: PreparedMethod[] = []
    const seenMethodIds = new Set<string>()
    const seenBuiltinKeys = new Set<string>()
    let keptSeen = 0
    for (const [index, row] of input.methodRows.entries()) {
        if (seenMethodIds.has(row.id)) {
            issues.push(
                issue(
                    `/methods/${index}/id`,
                    'archive.duplicate_method',
                    'The method id is repeated'
                )
            )
            continue
        }
        seenMethodIds.add(row.id)
        if (row.state !== undefined && row.state !== 'kept') {
            skippedMethods = true
            continue
        }
        keptSeen += 1
        if (keptSeen > projectMethodsMax) {
            skippedMethods = true
            continue
        }
        if (row.key !== null && row.key !== undefined) {
            if (
                !(libraryMethodKeys as readonly string[]).includes(row.key) ||
                row.origin !== 'postdot' ||
                seenBuiltinKeys.has(row.key)
            ) {
                skippedMethods = true
                continue
            }
            seenBuiltinKeys.add(row.key)
            methods.push({ builtinKey: row.key as LibraryMethodKey, row })
            continue
        }
        if (row.origin === 'postdot') {
            skippedMethods = true
            continue
        }
        let lines: unknown
        try {
            lines = JSON.parse(row.lines)
        } catch {
            skippedMethods = true
            continue
        }
        if (!Array.isArray(lines) || !lines.every(line => typeof line === 'string')) {
            skippedMethods = true
            continue
        }
        let checked: ReturnType<typeof checkMethodText>
        try {
            checked = checkMethodText({
                name: row.name,
                serves: row.serves,
                lines: lines as string[],
            })
        } catch {
            skippedMethods = true
            continue
        }
        const portraits = preparedPortraits(row)
        const trial = preparedTrial(row)
        if (portraits.dropped || trial.dropped) skippedMethods = true
        methods.push({
            own: {
                origin: row.origin,
                name: checked.name,
                serves: checked.serves,
                lines: checked.lines,
                portraits: portraits.portraits,
                trial: trial.trial,
            },
            row,
        })
    }

    const guidelines: PreparedGuideline[] = []
    const seenGuidelineIds = new Set<string>()
    let characters = 0
    let stopped = false
    for (const [index, row] of input.guidelineRows.entries()) {
        if (seenGuidelineIds.has(row.id)) {
            issues.push(
                issue(
                    `/guidelines/${index}/id`,
                    'archive.duplicate_guideline',
                    'The guideline id is repeated'
                )
            )
            continue
        }
        seenGuidelineIds.add(row.id)
        if (stopped || guidelines.length >= input.guidelineLimits.maxEntries) {
            skippedGuidelines = true
            stopped = true
            continue
        }
        if (!(projectGuidelineTopics as readonly string[]).includes(row.topic)) {
            skippedGuidelines = true
            continue
        }
        const checked = checkProjectGuidelineStatement(row.statement)
        // Channels are not recreated: a rule for one of them would hold for all.
        if (!checked.ok || (row.channel_ids ?? null) !== null) {
            skippedGuidelines = true
            continue
        }
        const length = [...checked.statement].length
        if (characters + length > input.guidelineLimits.maxCharacters) {
            skippedGuidelines = true
            stopped = true
            continue
        }
        characters += length
        guidelines.push({
            row: { ...row, topic: row.topic as ProjectGuidelineTopic },
            statement: checked.statement,
            origins: preparedOrigins(row),
        })
    }

    return {
        sources,
        methods,
        guidelines,
        skippedPrivateSources,
        skippedSources,
        skippedMethods,
        skippedGuidelines,
        issues,
    }
}
