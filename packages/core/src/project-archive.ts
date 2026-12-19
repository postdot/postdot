/**
 * The project archive format: one zip per project, one JSON document per
 * collection, plus the media files the project uses.
 *
 * `schemaVersion` is the only promise the format makes. A reader refuses an
 * archive whose version is newer than it understands, and an older version is
 * upgraded by the reader, never by rewriting the file. Adding a collection is a
 * minor change: a reader that does not know the collection skips it, and the
 * manifest names what was written so nothing is silent.
 *
 * Secret material is never a collection. Credentials, refresh tokens, webhook
 * secrets and connection rows are absent from the format, not filtered out of it,
 * so an archive cannot leak them by accident.
 */

export const projectArchiveFormat = 'postdot-project-archive'
export const projectArchiveSchemaVersion = 1

export const projectArchiveCollections = [
    'categories',
    'tags',
    'channelSets',
    'signatures',
    'channels',
    'posts',
    'postTags',
    'publications',
    'publicationTargets',
    'publicationTags',
    'publicationComments',
    'analytics',
    'cadences',
    'feeds',
    'feedItems',
    'mediaAssets',
] as const

export type ProjectArchiveCollection = (typeof projectArchiveCollections)[number]

/** Collections an import recreates. The rest are archived and reported as skipped. */
export const projectArchiveImportedCollections: readonly ProjectArchiveCollection[] = [
    'categories',
    'tags',
    'channelSets',
    'signatures',
    'channels',
    'posts',
    'postTags',
]

export interface ProjectArchiveManifest {
    readonly format: typeof projectArchiveFormat
    readonly schemaVersion: number
    readonly exportedAt: number
    /** A Postdot release name, kept for support rather than for parsing. */
    readonly generator: string
    readonly project: {
        readonly id: string
        readonly name: string
        readonly timeZone: string
    }
    readonly counts: Readonly<Record<string, number>>
    readonly media: {
        readonly assets: number
        readonly bytes: number
        /** Media that could not be read; the entry stays out and is counted here. */
        readonly missing: number
    }
    readonly skipped: readonly string[]
}

export function collectionEntryName(collection: ProjectArchiveCollection): string {
    return `collections/${collection}.json`
}

export function mediaEntryName(assetId: string, fileName: string): string {
    const safe = fileName.replace(/[^A-Za-z0-9._-]/g, '_').slice(-120)
    return `media/${assetId}/${safe === '' ? 'file' : safe}`
}

export interface ProjectArchiveImportResult {
    readonly projectId: string
    readonly counts: Readonly<Record<string, number>>
    /** Collections the archive carried that this version does not recreate. */
    readonly skipped: readonly string[]
}

/** Reading the manifest of an archive written by a newer Postdot. */
export class ProjectArchiveVersionError extends Error {
    constructor(
        readonly found: number,
        readonly supported: number
    ) {
        super(
            `The archive was written by a newer Postdot (format ${found}; this installation reads ${supported})`
        )
        this.name = 'ProjectArchiveVersionError'
    }
}
