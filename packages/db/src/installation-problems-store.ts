// cspell:ignore ESOCKETTIMEDOUT baprs
import { randomUUID } from 'node:crypto'

import { DomainInvariantError, requireNonBlank, requireTimestamp } from '@postdot/core'

import type { DatabaseHandle } from './client'

export const INSTALLATION_PROBLEM_SOURCES = [
    'publication',
    'webhook',
    'email',
    'worker',
    'media',
    'sign_in',
    'storage',
    'request',
] as const

export type InstallationProblemSource = (typeof INSTALLATION_PROBLEM_SOURCES)[number]

export const INSTALLATION_PROBLEM_MAX_ROWS = 500
export const INSTALLATION_PROBLEM_RETENTION_MS = 14 * 24 * 60 * 60 * 1000
export const INSTALLATION_PROBLEM_DEFAULT_LIMIT = 50
export const INSTALLATION_PROBLEM_MAX_LIMIT = 200
export const INSTALLATION_PROBLEM_MESSAGE_MAX_LENGTH = 280
export const INSTALLATION_PROBLEM_CODE_MAX_LENGTH = 80

const validSources = new Set<InstallationProblemSource>(INSTALLATION_PROBLEM_SOURCES)
const cursorPrefix = 'prb_cur:'
const validCodePattern = /^[a-z0-9][a-z0-9_.-]{0,79}$/i

const genericMessagesBySource: Readonly<Record<InstallationProblemSource, string>> = {
    publication: 'A publication could not be delivered.',
    webhook: 'A webhook delivery failed.',
    email: 'An e-mail could not be sent.',
    worker: 'A background task encountered an error.',
    media: 'A media file could not be processed.',
    sign_in: 'Single sign-on configuration could not be loaded.',
    storage: 'Media storage could not be accessed.',
    request: 'A request failed on the server.',
}

const errorCodeMessages: Readonly<Record<string, string>> = {
    ENOTFOUND: 'The remote host name could not be resolved.',
    EAI_AGAIN: 'The remote host name could not be resolved right now.',
    EDNS: 'The remote host name could not be resolved.',
    ECONNREFUSED: 'The remote server refused the connection.',
    ETIMEDOUT: 'The request timed out before the server responded.',
    ETIMEOUT: 'The request timed out before the server responded.',
    ESOCKETTIMEDOUT: 'The request timed out before the server responded.',
    ECONNRESET: 'The connection was closed unexpectedly by the remote server.',
    EPIPE: 'The connection was closed unexpectedly by the remote server.',
    EHOSTUNREACH: 'The remote server could not be reached over the network.',
    ENETUNREACH: 'The remote server could not be reached over the network.',
    CERT_HAS_EXPIRED: 'The remote server presented an expired TLS certificate.',
    CERT_NOT_YET_VALID: 'The remote server presented a TLS certificate that is not yet valid.',
    DEPTH_ZERO_SELF_SIGNED_CERT:
        'The remote server presented an untrusted self-signed TLS certificate.',
    SELF_SIGNED_CERT_IN_CHAIN: 'The remote server presented an untrusted TLS certificate chain.',
    UNABLE_TO_VERIFY_LEAF_SIGNATURE:
        'The TLS certificate from the remote server could not be verified.',
    UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'The TLS certificate issuer could not be verified.',
    ERR_TLS_CERT_ALTNAME_INVALID: 'The TLS certificate does not match the remote host name.',
    ERR_SSL_WRONG_VERSION_NUMBER: 'The TLS handshake with the remote server failed.',
    EPROTO: 'The TLS handshake with the remote server failed.',
    ENOSPC: 'There is not enough free disk space to complete the operation.',
    EACCES: 'The server does not have permission to access the required resource.',
    EPERM: 'The server does not have permission to access the required resource.',
    SQLITE_BUSY: 'The database was busy and could not complete the operation in time.',
    SQLITE_LOCKED: 'The database was busy and could not complete the operation in time.',
    EAUTH: 'Authentication with the remote server failed.',
}

const defaultAllowlistedMessagePatterns: readonly RegExp[] = [
    /^The provider answered HTTP \d{3} for its OpenID configuration\.?$/,
    /^The provider's OpenID configuration is missing required fields\.?$/,
    /^The provider's OpenID configuration could not be read\.?$/,
    /^The identity provider could not be reached\.?$/,
    /^Single sign-on discovery (?:failed|timed out)\.?$/,
    /^A webhook was paused after 3 days of failed deliveries\.?$/,
    /^Publication (?:delivery )?(?:failed|became ambiguous)(?: with [a-z0-9_.-]+)?\.?$/i,
    /^The publication outcome is uncertain and needs review\.?$/,
    /^(?:Image|Video|Media) (?:processing|conversion|inspection|import|upload) failed\.?$/,
    /^The (?:SMTP|e-mail) server (?:could not be reached|refused the connection|timed out|rejected the credentials|rejected the sender address|rejected a recipient address|failed TLS verification)\.?$/,
    /^Notification e-mail (?:could not be sent|delivery failed)\.?$/,
    /^Media storage (?:could not be reached|is out of disk space|denied access|failed to (?:read|write|delete) an object)\.?$/,
    /^Background (?:worker|scheduler|runtime|webhook|notification|media|realtime) (?:failed|encountered an error|stopped unexpectedly)\.?$/,
]

const forbiddenMessagePatterns: readonly RegExp[] = [
    // Control characters or multi-line content (including stack traces)
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/,
    // Em dash is disallowed in user-facing messages
    /\u2014/,
    // E-mail addresses
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
    // URLs with query strings, fragments, or embedded credentials
    /https?:\/\/[^\s]*[?&#@]/i,
    /[?&](?:token|code|key|secret|password|passwd|auth|sig|signature|access_token|refresh_token|client_secret|api_key|apikey)=/i,
    // Common secret, credential, or token markers
    /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/i,
    /\b(?:password|passwd|secret|client_secret|access_token|refresh_token|api_key|apikey|authorization)\s*[:=]/i,
    /-----BEGIN\s+[A-Z0-9 ]+-----/,
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
    /\b(?:whsec|pdk|pd|sk|pk|ghp|gho|ghu|ghs|xox[baprs])_[A-Za-z0-9_-]{8,}/i,
    // Long opaque token-like strings without whitespace
    /[A-Za-z0-9+/_-]{32,}/,
    // Stack trace markers and error class dumps
    /\bat\s+\S+\s*\(/,
    /\b(?:TypeError|SyntaxError|ReferenceError|RangeError|EvalError|URIError):/,
    // Local file paths and file URLs
    /\bfile:\/\//i,
    /(?:^|[\s(])\/(?:home|var|usr|etc|tmp|app|opt|srv|root)\/\S+/i,
    // Raw SQL / database driver errors
    /\bSQLITE_[A-Z_]+/,
    /\b(?:syntax error at or near|violates (?:foreign key|unique|check|not-null) constraint)\b/i,
    // Serialized JSON payloads
    /\{"[^"]+":/,
]

export interface InstallationProblem {
    readonly id: string
    readonly occurredAt: number
    readonly source: InstallationProblemSource
    readonly code: string
    readonly message: string
    readonly projectId: string | null
    readonly subjectType: string | null
    readonly subjectId: string | null
}

export interface RecordInstallationProblemInput {
    readonly id?: string
    readonly occurredAt?: number
    readonly source: InstallationProblemSource
    readonly code: string
    readonly message?: string
    readonly error?: unknown
    readonly projectId?: string | null
    readonly subjectType?: string | null
    readonly subjectId?: string | null
}

export interface ListInstallationProblemsInput {
    readonly limit?: number
    readonly before?: string | null
}

export interface InstallationProblemPage {
    readonly items: readonly InstallationProblem[]
    readonly nextCursor: string | null
}

export interface InstallationProblemsStoreOptions {
    readonly now?: () => number
    readonly maxRows?: number
    readonly retentionMs?: number
}

export interface InstallationProblemsStore {
    record(input: RecordInstallationProblemInput): Promise<InstallationProblem>
    list(input?: ListInstallationProblemsInput): Promise<InstallationProblemPage>
}

interface ProblemRow {
    readonly id: string
    readonly occurredAt: number
    readonly source: InstallationProblemSource
    readonly code: string
    readonly message: string
    readonly projectId: string | null
    readonly subjectType: string | null
    readonly subjectId: string | null
}

export function genericProblemMessage(source: InstallationProblemSource): string {
    return genericMessagesBySource[source]
}

export function isSafeProblemText(text: string): boolean {
    const trimmed = text.trim()
    if (trimmed.length === 0 || trimmed.length > INSTALLATION_PROBLEM_MESSAGE_MAX_LENGTH) {
        return false
    }
    return !forbiddenMessagePatterns.some(pattern => pattern.test(trimmed))
}

/**
 * Ensures a curated message is a single plain sentence safe to display or share.
 * Falls back to the generic sentence for `source` if the text fails any safety check.
 */
export function sanitizeProblemMessage(source: InstallationProblemSource, message: string): string {
    const trimmed = message.trim()
    if (!isSafeProblemText(trimmed)) {
        return genericProblemMessage(source)
    }
    return trimmed
}

/**
 * Turns any error into a single plain sentence safe to store and show to operators.
 * Keeps a short allowlisted message or maps a known error code; otherwise returns
 * a generic sentence for `source`.
 */
export function toSafeProblemMessage(
    source: InstallationProblemSource,
    error: unknown,
    options: { readonly allowlist?: readonly RegExp[] } = {}
): string {
    const allowlist = options.allowlist
        ? [...options.allowlist, ...defaultAllowlistedMessagePatterns]
        : defaultAllowlistedMessagePatterns

    const candidate = extractErrorMessage(error)
    if (candidate !== null) {
        const trimmed = candidate.trim()
        if (isSafeProblemText(trimmed) && allowlist.some(pattern => pattern.test(trimmed))) {
            return ensureSentenceEnding(trimmed)
        }
    }

    const errorCode = extractErrorCode(error)
    if (errorCode !== undefined) {
        const mapped = errorCodeMessages[errorCode]
        if (mapped !== undefined) return mapped
    }

    if (isAbortOrTimeoutError(error)) {
        return errorCodeMessages.ETIMEDOUT!
    }

    return genericProblemMessage(source)
}

export function createInstallationProblemsStore(
    database: DatabaseHandle,
    options: InstallationProblemsStoreOptions = {}
): InstallationProblemsStore {
    const { sql } = database
    const now = options.now ?? Date.now
    const maxRows = options.maxRows ?? INSTALLATION_PROBLEM_MAX_ROWS
    const retentionMs = options.retentionMs ?? INSTALLATION_PROBLEM_RETENTION_MS

    if (!Number.isSafeInteger(maxRows) || maxRows < 1) {
        throw new DomainInvariantError('invalid_input', 'maxRows must be a positive integer')
    }
    if (!Number.isSafeInteger(retentionMs) || retentionMs < 1) {
        throw new DomainInvariantError('invalid_input', 'retentionMs must be a positive integer')
    }

    const insertStatement = sql.statement<
        never,
        [
            id: string,
            occurredAt: number,
            source: InstallationProblemSource,
            code: string,
            message: string,
            projectId: string | null,
            subjectType: string | null,
            subjectId: string | null,
        ]
    >(`
        insert into installation_problems (
            id,
            occurred_at,
            source,
            code,
            message,
            project_id,
            subject_type,
            subject_id
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
    `)

    const pruneExpiredStatement = sql.statement<never, [cutoff: number]>(`
        delete from installation_problems
        where occurred_at < ?1
    `)

    const pruneOverflowStatement = sql.statement<never, [maxRows: number]>(`
        delete from installation_problems
        where id not in (
            select id from installation_problems
            order by occurred_at desc, id desc
            limit ?1
        )
    `)

    const listFirstPageStatement = sql.statement<ProblemRow, [limit: number]>(`
        select
            id,
            occurred_at as occurredAt,
            source,
            code,
            message,
            project_id as projectId,
            subject_type as subjectType,
            subject_id as subjectId
        from installation_problems
        order by occurred_at desc, id desc
        limit ?1
    `)

    const listBeforeStatement = sql.statement<
        ProblemRow,
        [occurredAt: number, id: string, limit: number]
    >(`
        select
            id,
            occurred_at as occurredAt,
            source,
            code,
            message,
            project_id as projectId,
            subject_type as subjectType,
            subject_id as subjectId
        from installation_problems
        where occurred_at < ?1
           or (occurred_at = ?1 and id < ?2)
        order by occurred_at desc, id desc
        limit ?3
    `)

    return {
        async record(input: RecordInstallationProblemInput): Promise<InstallationProblem> {
            if (!validSources.has(input.source)) {
                throw new DomainInvariantError('invalid_input', 'problem source is invalid')
            }
            const id =
                input.id === undefined ? `prb_${randomUUID()}` : requireNonBlank(input.id, 'id')
            const code = normalizeCode(input.code)
            const currentNow = requireTimestamp(now(), 'now')
            const occurredAt =
                input.occurredAt === undefined
                    ? currentNow
                    : requireTimestamp(input.occurredAt, 'occurredAt')
            const projectId = normalizeNullableString(input.projectId, 'projectId')
            const subjectType = normalizeNullableString(input.subjectType, 'subjectType')
            const subjectId = normalizeNullableString(input.subjectId, 'subjectId')
            if ((subjectType === null) !== (subjectId === null)) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'subjectType and subjectId must both be provided or both omitted'
                )
            }

            const message =
                input.message !== undefined
                    ? sanitizeProblemMessage(input.source, input.message)
                    : toSafeProblemMessage(input.source, input.error)

            const cutoff = Math.max(0, Math.max(currentNow, occurredAt) - retentionMs)

            await sql.transaction(async () => {
                await insertStatement.run(
                    id,
                    occurredAt,
                    input.source,
                    code,
                    message,
                    projectId,
                    subjectType,
                    subjectId
                )
                await pruneExpiredStatement.run(cutoff)
                await pruneOverflowStatement.run(maxRows)
            }, 'immediate')

            return {
                id,
                occurredAt,
                source: input.source,
                code,
                message,
                projectId,
                subjectType,
                subjectId,
            }
        },

        async list(input: ListInstallationProblemsInput = {}): Promise<InstallationProblemPage> {
            const limit = input.limit ?? INSTALLATION_PROBLEM_DEFAULT_LIMIT
            if (
                !Number.isSafeInteger(limit) ||
                limit < 1 ||
                limit > INSTALLATION_PROBLEM_MAX_LIMIT
            ) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `problem list limit must be between 1 and ${INSTALLATION_PROBLEM_MAX_LIMIT}`
                )
            }
            const before = parseProblemCursor(input.before)
            const rows =
                before === null
                    ? await listFirstPageStatement.all(limit + 1)
                    : await listBeforeStatement.all(before.occurredAt, before.id, limit + 1)
            const hasMore = rows.length > limit
            const items = rows.slice(0, limit).map(toProblem)
            const last = hasMore ? items.at(-1) : undefined
            return {
                items,
                nextCursor:
                    last === undefined ? null : encodeProblemCursor(last.occurredAt, last.id),
            }
        },
    }
}

function normalizeCode(value: string): string {
    const trimmed = requireNonBlank(value, 'code')
    if (trimmed.length > INSTALLATION_PROBLEM_CODE_MAX_LENGTH || !validCodePattern.test(trimmed)) {
        throw new DomainInvariantError('invalid_input', 'problem code is invalid')
    }
    return trimmed
}

function normalizeNullableString(value: string | null | undefined, field: string): string | null {
    if (value === undefined || value === null) return null
    return requireNonBlank(value, field)
}

function encodeProblemCursor(occurredAt: number, id: string): string {
    return `${cursorPrefix}${occurredAt}:${encodeURIComponent(id)}`
}

function parseProblemCursor(
    cursor: string | null | undefined
): { readonly occurredAt: number; readonly id: string } | null {
    if (cursor === null || cursor === undefined) return null
    if (!cursor.startsWith(cursorPrefix)) {
        throw new DomainInvariantError('invalid_input', 'problem cursor is invalid')
    }
    const separator = cursor.indexOf(':', cursorPrefix.length)
    if (separator < 0) {
        throw new DomainInvariantError('invalid_input', 'problem cursor is invalid')
    }
    const occurredAt = Number(cursor.slice(cursorPrefix.length, separator))
    let id: string
    try {
        id = decodeURIComponent(cursor.slice(separator + 1))
    } catch {
        throw new DomainInvariantError('invalid_input', 'problem cursor is invalid')
    }
    if (
        !Number.isSafeInteger(occurredAt) ||
        occurredAt < 0 ||
        id.length === 0 ||
        encodeProblemCursor(occurredAt, id) !== cursor
    ) {
        throw new DomainInvariantError('invalid_input', 'problem cursor is invalid')
    }
    return { occurredAt, id }
}

function toProblem(row: ProblemRow): InstallationProblem {
    return {
        id: row.id,
        occurredAt: row.occurredAt,
        source: row.source,
        code: row.code,
        message: row.message,
        projectId: row.projectId,
        subjectType: row.subjectType,
        subjectId: row.subjectId,
    }
}

function extractErrorMessage(error: unknown): string | null {
    if (typeof error === 'string') return error
    if (error instanceof Error) return error.message
    if (typeof error === 'object' && error !== null && 'message' in error) {
        const message = (error as { readonly message?: unknown }).message
        if (typeof message === 'string') return message
    }
    return null
}

function extractErrorCode(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null) return undefined
    const record = error as { readonly code?: unknown; readonly cause?: unknown }
    if (typeof record.code === 'string' && record.code.length > 0) {
        return record.code
    }
    if (record.cause !== undefined && record.cause !== error) {
        return extractErrorCode(record.cause)
    }
    return undefined
}

function isAbortOrTimeoutError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const record = error as { readonly name?: unknown; readonly cause?: unknown }
    if (record.name === 'AbortError' || record.name === 'TimeoutError') return true
    if (record.cause !== undefined && record.cause !== error) {
        return isAbortOrTimeoutError(record.cause)
    }
    return false
}

function ensureSentenceEnding(text: string): string {
    return /[.!?]$/.test(text) ? text : `${text}.`
}
