import { ApiError } from './api-transport'

/**
 * Pure rules for the Project settings archive rows (download and import).
 *
 * The import size bound follows from the API contract, not from a UI
 * preference: an import arrives as one JSON request body capped at 16 MiB
 * (`apps/api/src/request-body.ts`), and the archive travels base64 encoded,
 * which grows it by a third, plus a small JSON envelope. A file at this bound
 * still fits the request; anything larger is refused before it is read.
 * The server also accepts at most 1,024 archive entries and reports that
 * refusal with its own error, which the import dialog maps below.
 */
export const projectArchiveImportLimitBytes = Math.floor(((16 * 1024 * 1024 - 1024) / 4) * 3)

/** Whether a chosen file can be sent as an import, and why not when it cannot. */
export function validateProjectArchiveFile(file: { readonly size: number }): 'too_large' | null {
    return file.size > projectArchiveImportLimitBytes ? 'too_large' : null
}

/** Base64 for a whole file without spreading megabytes into one call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
    const chunkSize = 0x8000
    let text = ''
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        text += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
    }
    return btoa(text)
}

/**
 * Downloading an archive needs a project editor: the API answers editors
 * only, because a ready archive carries a download link.
 */
export function canDownloadProjectArchive(role: string | null | undefined): boolean {
    return role === 'owner' || role === 'editor'
}

/**
 * Importing creates a new project in a workspace, so the API requires a
 * workspace owner or administrator there, not a project role.
 */
export function canImportProjectArchive(workspaceRole: string | null | undefined): boolean {
    return workspaceRole === 'owner' || workspaceRole === 'admin'
}

export type ProjectArchiveImportErrorKind =
    | 'too_large'
    | 'too_many_files'
    | 'not_archive'
    | 'newer_version'
    | 'damaged'
    | 'empty'
    | 'forbidden'
    | 'failed'

/** The plain-language refusal an import error belongs to, from its API code. */
export function projectArchiveImportErrorKind(error: unknown): ProjectArchiveImportErrorKind {
    if (!(error instanceof ApiError)) return 'failed'
    switch (error.code) {
        case 'payload_too_large':
            return 'too_large'
        case 'unsupported_archive_version':
            return 'newer_version'
        case 'empty_archive':
            return 'empty'
        case 'forbidden':
        case 'no_workspace':
            return 'forbidden'
        case 'not_a_postdot_archive':
            // The zip reader names the entry bound in its own refusal; the
            // dialog answers that one case with the file-count limit.
            return error.message.includes('more entries') ? 'too_many_files' : 'not_archive'
        case 'invalid_archive':
            return 'damaged'
        default:
            return 'failed'
    }
}

export interface ProjectArchiveImportSummary {
    readonly posts: number
    readonly tags: number
    readonly signatures: number
}

/** The rows an import recreated, read from the counts it reports. */
export function projectArchiveImportSummary(
    counts: Readonly<Record<string, number>>
): ProjectArchiveImportSummary {
    return {
        posts: counts.posts ?? 0,
        tags: counts.tags ?? 0,
        signatures: counts.signatures ?? 0,
    }
}

export interface ProjectArchiveSkippedSummary {
    readonly channels: boolean
    readonly comments: boolean
    readonly media: boolean
    readonly feeds: boolean
}

/**
 * What an import deliberately did not recreate, grouped into the words a
 * person uses. The archive carries these collections; the result names each
 * group the archive actually held, so nothing is dropped silently.
 */
export function projectArchiveSkippedSummary(
    skipped: readonly string[]
): ProjectArchiveSkippedSummary {
    const carried = new Set(skipped)
    return {
        channels:
            carried.has('channels') ||
            carried.has('publications') ||
            carried.has('publicationTargets') ||
            carried.has('publicationTags'),
        comments: carried.has('publicationComments'),
        media: carried.has('mediaAssets'),
        feeds: carried.has('feeds') || carried.has('feedItems'),
    }
}
