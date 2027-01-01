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

import { Type, type Static } from 'typebox'
import Schema from 'typebox/schema'

import {
    hasValidationErrors,
    type ValidationIssue,
    type ValidationResult,
    validationFailure,
    validationSuccess,
} from './validation'

export const projectArchiveFormat = 'postdot-project-archive'
export const projectArchiveSchemaVersion = 1

export const projectArchiveCollections = [
    'categories',
    'tags',
    'channelSets',
    'signatures',
    'imageDesigns',
    'linksPage',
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
    'sources',
    'methods',
    'guidelines',
    'mediaAssets',
] as const

export type ProjectArchiveCollection = (typeof projectArchiveCollections)[number]

/** Collections an import recreates. The rest are archived and reported as skipped. */
export const projectArchiveImportedCollections: readonly ProjectArchiveCollection[] = [
    'tags',
    'signatures',
    'posts',
    'postTags',
    'sources',
    'methods',
    'guidelines',
]

/**
 * Import bounds. An import arrives as one request body and is read whole, so
 * the limits are the request's, not the format's: an installation that needs
 * more than this imports through a future streaming path, not a bigger body.
 */
export const projectArchiveLimits = {
    maxBytes: 128 * 1024 * 1024,
    maxEntryBytes: 128 * 1024 * 1024,
    maxEntries: 1024,
} as const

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

/**
 * The import contract. Everything an archive carries into a new project is
 * checked against these schemas before a single row is written, so a malformed
 * or hostile archive fails whole instead of leaving a half-built project.
 * Rows keep the database column names of the exporting installation; unknown
 * columns are ignored here and never reach an insert.
 */

const timestamp = Type.Integer({ minimum: 0 })
const optionalTimestamp = Type.Optional(timestamp)
const nullableTimestamp = Type.Optional(Type.Union([timestamp, Type.Null()]))

export const projectArchiveManifestSchema = Type.Object({
    format: Type.Literal(projectArchiveFormat),
    schemaVersion: Type.Integer({ minimum: 1 }),
    exportedAt: timestamp,
    generator: Type.String({ maxLength: 200 }),
    project: Type.Object({
        id: Type.String({ minLength: 1, maxLength: 255 }),
        name: Type.String({ minLength: 1, maxLength: 10_000 }),
        timeZone: Type.String({ minLength: 1, maxLength: 100 }),
    }),
    counts: Type.Record(Type.String(), Type.Integer({ minimum: 0 })),
    media: Type.Object({
        assets: Type.Integer({ minimum: 0 }),
        bytes: Type.Integer({ minimum: 0 }),
        missing: Type.Integer({ minimum: 0 }),
    }),
    skipped: Type.Array(Type.String({ maxLength: 100 })),
})

export const projectArchiveTagRowSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 255 }),
    name: Type.String({ minLength: 1, maxLength: 10_000 }),
    state: Type.Optional(Type.Union([Type.Literal('active'), Type.Literal('archived')])),
    archived_at: nullableTimestamp,
    created_at: optionalTimestamp,
    updated_at: optionalTimestamp,
})

export const projectArchiveSignatureRowSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 255 }),
    text: Type.String({ maxLength: 1_000_000 }),
    is_default: Type.Optional(Type.Union([Type.Boolean(), Type.Literal(0), Type.Literal(1)])),
    revision: Type.Optional(Type.Integer({ minimum: 1 })),
    created_at: optionalTimestamp,
    updated_at: optionalTimestamp,
})

export const projectArchivePostRowSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 255 }),
    title: Type.Optional(Type.Union([Type.String({ maxLength: 10_000 }), Type.Null()])),
    source_content: Type.String({ maxLength: 4_000_000 }),
    source_revision: Type.Optional(Type.Integer({ minimum: 1 })),
    created_at: optionalTimestamp,
    updated_at: optionalTimestamp,
    deleted_at: nullableTimestamp,
    deleted_by_actor_id: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 255 }), Type.Null()])
    ),
    assignee_user_id: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 255 }), Type.Null()])
    ),
})

export const projectArchivePostTagRowSchema = Type.Object({
    post_id: Type.String({ minLength: 1, maxLength: 255 }),
    tag_id: Type.String({ minLength: 1, maxLength: 255 }),
    created_at: optionalTimestamp,
})

export const projectArchiveMediaAssetRowSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 255 }),
    original_filename: Type.String({ minLength: 1, maxLength: 10_000 }),
    state: Type.Optional(Type.String({ maxLength: 50 })),
    archived_at: nullableTimestamp,
    created_at: optionalTimestamp,
    updated_at: optionalTimestamp,
})

const optionalFlag = Type.Optional(Type.Union([Type.Boolean(), Type.Literal(0), Type.Literal(1)]))

/**
 * One project source as the archive carries it. A source read through a
 * connection is `private`: it has a name and nothing else, because its address
 * and words belong to that connection, not to the project file. `note_text`
 * holds a note's words and `file_text` a sent file's words; a library file is
 * carried by `media_asset_id` alone, pointing at the exported media entry.
 * Reading copies of address sources never appear here: they are read again.
 * The text ceilings here are generous on purpose: they bound a hostile file's
 * memory, while the reader decides per row what may come back and what is left
 * out and named, so one over-long note never refuses a whole honest archive.
 */
export const projectArchiveSourceRowSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 255 }),
    kind: Type.Union([
        Type.Literal('site'),
        Type.Literal('page'),
        Type.Literal('repository'),
        Type.Literal('file'),
        Type.Literal('note'),
    ]),
    name: Type.String({ minLength: 1, maxLength: 100_000 }),
    address: Type.Optional(Type.Union([Type.String({ maxLength: 100_000 }), Type.Null()])),
    media_asset_id: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 255 }), Type.Null()])
    ),
    auto_named: optionalFlag,
    ours_at: nullableTimestamp,
    private: optionalFlag,
    note_text: Type.Optional(Type.Union([Type.String({ maxLength: 10_000_000 }), Type.Null()])),
    file_text: Type.Optional(Type.Union([Type.String({ maxLength: 10_000_000 }), Type.Null()])),
    created_at: optionalTimestamp,
    updated_at: optionalTimestamp,
})

/**
 * One method the project uses, as the archive carries it. A built-in method is
 * its `key` alone: its words stay in the code, in each language. An own method
 * is whole, portraits and trial included. `lines`, `portraits` and `trial` are
 * the JSON texts the exporting installation stored.
 */
export const projectArchiveMethodRowSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 255 }),
    key: Type.Optional(Type.Union([Type.String({ minLength: 1, maxLength: 100 }), Type.Null()])),
    origin: Type.Union([
        Type.Literal('postdot'),
        Type.Literal('accounts'),
        Type.Literal('project'),
        Type.Literal('person'),
    ]),
    name: Type.String({ maxLength: 100_000 }),
    serves: Type.String({ maxLength: 100_000 }),
    lines: Type.String({ maxLength: 1_000_000 }),
    state: Type.Optional(
        Type.Union([
            Type.Literal('waiting'),
            Type.Literal('kept'),
            Type.Literal('refused'),
            Type.Literal('removed'),
        ])
    ),
    portraits: Type.Optional(Type.String({ maxLength: 10_000_000 })),
    trial: Type.Optional(Type.Union([Type.String({ maxLength: 1_000_000 }), Type.Null()])),
    revision: Type.Optional(Type.Integer({ minimum: 1 })),
    created_at: optionalTimestamp,
    updated_at: optionalTimestamp,
})

/**
 * One project guideline as the archive carries it: the rule itself, its
 * topic and source, the words it came from, and the posts it comes from.
 * The conversation it was said in is not carried. Channels are named so that a
 * rule meant for one of them is left out on import, never widened to all.
 */
export const projectArchiveGuidelineRowSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 255 }),
    topic: Type.String({ minLength: 1, maxLength: 100 }),
    statement: Type.String({ minLength: 1, maxLength: 10_000 }),
    channel_ids: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    source: Type.Union([Type.Literal('assistant'), Type.Literal('studio'), Type.Literal('api')]),
    basis: Type.Optional(Type.Union([Type.String({ maxLength: 300 }), Type.Null()])),
    origins: Type.Optional(Type.Union([Type.String({ maxLength: 1_000_000 }), Type.Null()])),
    revision: Type.Optional(Type.Integer({ minimum: 1 })),
    created_at: optionalTimestamp,
    updated_at: optionalTimestamp,
})

export type ProjectArchiveTagRow = Static<typeof projectArchiveTagRowSchema>
export type ProjectArchiveSignatureRow = Static<typeof projectArchiveSignatureRowSchema>
export type ProjectArchivePostRow = Static<typeof projectArchivePostRowSchema>
export type ProjectArchivePostTagRow = Static<typeof projectArchivePostTagRowSchema>
export type ProjectArchiveMediaAssetRow = Static<typeof projectArchiveMediaAssetRowSchema>
export type ProjectArchiveSourceRow = Static<typeof projectArchiveSourceRowSchema>
export type ProjectArchiveMethodRow = Static<typeof projectArchiveMethodRowSchema>
export type ProjectArchiveGuidelineRow = Static<typeof projectArchiveGuidelineRowSchema>

function schemaIssuesOf(
    validator: {
        Errors(
            value: unknown
        ): readonly [unknown, readonly { instancePath: string; keyword: string; message: string }[]]
    },
    value: unknown,
    path: string
): ValidationIssue[] {
    const [, errors] = validator.Errors(value)
    return errors.map(error => ({
        path: `${path}${error.instancePath}`,
        code: `schema.${error.keyword}`,
        message: error.message,
        severity: 'error',
        source: 'schema',
    }))
}

const manifestValidator = Schema.Compile(projectArchiveManifestSchema)
const tagValidator = Schema.Compile(projectArchiveTagRowSchema)
const signatureValidator = Schema.Compile(projectArchiveSignatureRowSchema)
const postValidator = Schema.Compile(projectArchivePostRowSchema)
const postTagValidator = Schema.Compile(projectArchivePostTagRowSchema)
const mediaAssetValidator = Schema.Compile(projectArchiveMediaAssetRowSchema)
const sourceValidator = Schema.Compile(projectArchiveSourceRowSchema)
const methodValidator = Schema.Compile(projectArchiveMethodRowSchema)
const guidelineValidator = Schema.Compile(projectArchiveGuidelineRowSchema)

export function validateProjectArchiveManifest(
    value: unknown
): ValidationResult<ProjectArchiveManifest> {
    if (!manifestValidator.Check(value))
        return validationFailure(schemaIssuesOf(manifestValidator, value, ''))
    return validationSuccess(value as ProjectArchiveManifest)
}

function validateRows<Row>(
    value: unknown,
    validator: {
        Check(value: unknown): boolean
        Errors(
            value: unknown
        ): readonly [unknown, readonly { instancePath: string; keyword: string; message: string }[]]
    },
    collection: string
): ValidationResult<Row[]> {
    if (!Array.isArray(value)) {
        return validationFailure([
            {
                path: '',
                code: 'archive.not_a_list',
                message: `${collection} is not a list`,
                severity: 'error',
                source: 'domain',
            },
        ])
    }
    const issues: ValidationIssue[] = []
    const rows: Row[] = []
    for (const [index, row] of value.entries()) {
        if (validator.Check(row)) {
            rows.push(row as Row)
        } else {
            issues.push(...schemaIssuesOf(validator, row, `/${index}`))
        }
    }
    return hasValidationErrors(issues) ? validationFailure(issues) : validationSuccess(rows, issues)
}

export function validateProjectArchiveTagRows(
    value: unknown
): ValidationResult<ProjectArchiveTagRow[]> {
    return validateRows(value, tagValidator, 'tags')
}

export function validateProjectArchiveSignatureRows(
    value: unknown
): ValidationResult<ProjectArchiveSignatureRow[]> {
    return validateRows(value, signatureValidator, 'signatures')
}

export function validateProjectArchivePostRows(
    value: unknown
): ValidationResult<ProjectArchivePostRow[]> {
    return validateRows(value, postValidator, 'posts')
}

export function validateProjectArchivePostTagRows(
    value: unknown
): ValidationResult<ProjectArchivePostTagRow[]> {
    return validateRows(value, postTagValidator, 'postTags')
}

export function validateProjectArchiveMediaAssetRows(
    value: unknown
): ValidationResult<ProjectArchiveMediaAssetRow[]> {
    return validateRows(value, mediaAssetValidator, 'mediaAssets')
}

export function validateProjectArchiveSourceRows(
    value: unknown
): ValidationResult<ProjectArchiveSourceRow[]> {
    return validateRows(value, sourceValidator, 'sources')
}

export function validateProjectArchiveMethodRows(
    value: unknown
): ValidationResult<ProjectArchiveMethodRow[]> {
    return validateRows(value, methodValidator, 'methods')
}

export function validateProjectArchiveGuidelineRows(
    value: unknown
): ValidationResult<ProjectArchiveGuidelineRow[]> {
    return validateRows(value, guidelineValidator, 'guidelines')
}

/** The slice of `project.json` an import reads: a name and a time zone. */
export interface ProjectArchiveProjectDocument {
    readonly name?: string
    readonly time_zone?: string
}

export function validateProjectArchiveProjectDocument(
    value: unknown
): ValidationResult<ProjectArchiveProjectDocument> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return validationFailure([
            {
                path: '',
                code: 'archive.not_an_object',
                message: 'project.json is not an object',
                severity: 'error',
                source: 'domain',
            },
        ])
    }
    const document = value as Record<string, unknown>
    const issues: ValidationIssue[] = []
    if (
        document.name !== undefined &&
        (typeof document.name !== 'string' ||
            document.name.trim() === '' ||
            document.name.length > 10_000)
    ) {
        issues.push({
            path: '/name',
            code: 'archive.project_name_invalid',
            message: 'The archived project name is not a usable name',
            severity: 'error',
            source: 'domain',
        })
    }
    if (document.time_zone !== undefined) {
        let valid = typeof document.time_zone === 'string'
        if (valid) {
            try {
                Intl.DateTimeFormat(undefined, { timeZone: document.time_zone as string })
            } catch {
                valid = false
            }
        }
        if (!valid) {
            issues.push({
                path: '/time_zone',
                code: 'archive.project_time_zone_invalid',
                message: 'The archived project time zone is not recognized',
                severity: 'error',
                source: 'domain',
            })
        }
    }
    if (issues.length > 0) return validationFailure(issues)
    return validationSuccess({
        ...(typeof document.name === 'string' ? { name: document.name } : {}),
        ...(typeof document.time_zone === 'string' ? { time_zone: document.time_zone } : {}),
    })
}
