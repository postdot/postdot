import { createHash } from 'node:crypto'

import type {
    ProjectSource,
    ProjectSourceDocument,
    ProjectSourceKind,
    ProjectSourceProblem,
    ProjectSourceReadResult,
    ProjectSourceSearchHit,
    ProjectSourceState,
    SourcePage,
    SourceRead,
} from '@postdot/core'
import {
    looksLikeAssistantMemoryCredential,
    projectSourceLimits,
    serviceOfSource,
    sourcePageAtOffset,
    stripSourcePageMarkers,
} from '@postdot/core'

import { foldSearchText, searchTextTerms } from './assistant-search-text'
import type { DatabaseHandle } from './client'

interface SourceRow {
    readonly id: string
    readonly project_id: string
    readonly kind: string
    readonly name: string
    readonly address: string | null
    readonly media_asset_id: string | null
    readonly credential_id: string | null
    readonly state: string
    readonly failure_reason: string | null
    readonly failure_code: string | null
    readonly ours_at: number | string | null
    readonly read_from: string | null
    readonly auto_named: number | string
    readonly etag: string | null
    readonly last_modified: string | null
    readonly last_read_at: number | string | null
    readonly next_refresh_at: number | string | null
    readonly consecutive_failures: number | string
    readonly document_count: number | string
    readonly total_bytes: number | string
    readonly created_by_actor_id: string
    readonly created_at: number | string
    readonly updated_at: number | string
}

interface DocumentMetaRow {
    readonly id: string
    readonly source_id: string
    readonly path: string
    readonly address: string
    readonly title: string
    readonly char_count: number | string
    readonly byte_size: number | string
    readonly etag: string | null
    readonly last_modified: string | null
    readonly content_hash: string
    readonly updated_at: number | string
}

interface SearchHitRow {
    readonly document_id: string
    readonly source_id: string
    readonly source_name: string
    readonly source_kind: string
    readonly credential_id: string | null
    readonly path: string
    readonly address: string
    readonly title: string
    readonly body: string
    readonly content_hash: string
    readonly source_address: string | null
    readonly read_from: string | null
}

interface ReadDocRow {
    readonly document_id: string
    readonly source_id: string
    readonly source_name: string
    readonly source_kind: string
    readonly credential_id: string | null
    readonly path: string
    readonly address: string
    readonly title: string
    readonly body: string
    readonly content_hash: string
    readonly source_address: string | null
    readonly read_from: string | null
}

export interface CreateProjectSourceInput {
    readonly id: string
    readonly projectId: string
    readonly kind: ProjectSourceKind
    readonly name: string
    /** The name is Postdot's: it follows the source until somebody chooses one. */
    readonly autoNamed?: boolean
    readonly address?: string | null
    readonly mediaAssetId?: string | null
    readonly credentialId?: string | null
    readonly noteText?: string | null
    /** The words of a file that was sent: the file itself is not kept. */
    readonly fileText?: string | null
    /** A sent file already cut into document parts, each within the per-document limit. */
    readonly fileDocuments?: readonly {
        readonly path: string
        readonly title: string
        readonly body: string
    }[]
    /** The sent file held more text than one source may keep. */
    readonly filePartial?: boolean
    readonly createdByActorId: string
    readonly now: number
}

export interface UpsertSourceDocumentInput {
    readonly id: string
    readonly path: string
    readonly address: string
    readonly title: string
    readonly body: string
    readonly etag?: string | null
    readonly lastModified?: string | null
}

const sourceColumns = `"id", "project_id", "kind", "name", "address", "media_asset_id", "credential_id",
    "state", "failure_reason", "etag", "last_modified", "last_read_at", "next_refresh_at",
    "consecutive_failures", "document_count", "total_bytes", "created_by_actor_id", "created_at", "updated_at",
    "failure_code", "ours_at", "read_from", "auto_named"`

function toNumber(value: number | string | null): number | null {
    return value === null ? null : Number(value)
}

function presentSource(row: SourceRow): ProjectSource {
    return {
        id: row.id,
        projectId: row.project_id,
        kind: row.kind as ProjectSourceKind,
        name: row.name,
        autoNamed: Number(row.auto_named) === 1,
        address: row.address,
        mediaAssetId: row.media_asset_id,
        credentialId: row.credential_id,
        state: row.state as ProjectSourceState,
        failureReason: row.failure_reason,
        // While it is read again, what went wrong before is over.
        problem: row.state === 'reading' ? null : (row.failure_code as ProjectSourceProblem | null),
        oursAt: toNumber(row.ours_at),
        readFrom: readFromOf(row.kind, row.address, row.read_from),
        etag: row.etag,
        lastModified: row.last_modified,
        lastReadAt: toNumber(row.last_read_at),
        nextRefreshAt: toNumber(row.next_refresh_at),
        consecutiveFailures: Number(row.consecutive_failures),
        documentCount: Number(row.document_count),
        totalBytes: Number(row.total_bytes),
        createdByActorId: row.created_by_actor_id,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
    }
}

/** Whose place an address is: its host, and the owner too on a service that hosts everybody. */
export function sourcePlace(kind: ProjectSourceKind, address: string): string {
    const url = new URL(address)
    const host = url.hostname.toLowerCase()
    return kind === 'repository'
        ? `${host}${url.pathname.replace(/\/+$/u, '').toLowerCase()}`
        : host
}

const readFromOf = (kind: string, address: string | null, readFrom: string | null) =>
    readFrom ?? (address === null ? null : sourcePlace(kind as ProjectSourceKind, address))

/**
 * What a read keeps to say later whether the source is still the same place: its address, and where
 * that address really led. A file or a note has none, and stays what it is.
 */
export const placeOfSource = (source: Pick<ProjectSource, 'address' | 'readFrom'>): string =>
    `${source.address ?? ''} ${source.readFrom ?? ''}`.trim()

const placeOfDocument = (row: ReadDocRow | SearchHitRow) =>
    placeOfSource({
        address: row.source_address,
        readFrom: readFromOf(row.source_kind, row.source_address, row.read_from),
    })

/** A passage as people read it, without the marks of Markdown. */
const plainPassage = (text: string) =>
    text
        .replace(/!\[[^\]]*\]\([^)]*\)/gu, '')
        .replace(/\[([^\]]*)\]\([^)]*\)?/gu, '$1')
        .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gmu, '')
        .replace(/[*`]{1,3}|(?<![\p{L}\p{N}])_{1,3}|_{1,3}(?![\p{L}\p{N}])/gu, '')
        .replace(/[ \t]*\|[ \t]*/gu, ' ')
        .trim()

/** The longest passage given for one page. */
const passageMax = 6_000

function buildSearchTerms(title: string, path: string, body: string): string {
    // Deduplicating or capping is unnecessary for reasonable document sizes, but
    // we clean NUL bytes so PostgreSQL text columns never reject a document.
    const clean = `${title}\n${path}\n${body}`.replaceAll('\0', ' ')
    return searchTextTerms(clean).join(' ')
}

function hashBody(title: string, address: string, body: string): string {
    return createHash('sha256').update(`${title}\0${address}\0${body}`).digest('hex')
}

function cleanBody(body: string): string {
    return body.replaceAll('\0', ' ')
}

function buildFtsQuery(terms: readonly string[], postgres: boolean, mode: 'and' | 'or'): string {
    const unique = [...new Set(terms)].slice(0, 12)
    if (unique.length === 0) return ''
    const joiner = mode === 'and' ? (postgres ? ' & ' : ' AND ') : postgres ? ' | ' : ' OR '
    return unique
        .map((term, index) => {
            const prefix = index === unique.length - 1
            return postgres ? `${term}${prefix ? ':*' : ''}` : `"${term}"${prefix ? '*' : ''}`
        })
        .join(joiner)
}

const wordPattern = /[\p{L}\p{N}\p{M}]+/gu

/**
 * Finds the best short passage in `body` matching `terms`, returning the excerpt,
 * its 0-based character offset and its 1-based line number so `read_source` can
 * jump directly to that place.
 */
export function extractSourcePassage(
    body: string,
    terms: readonly string[],
    windowChars = 320
): {
    readonly excerpt: string
    readonly offset: number
    readonly matchOffset: number
    readonly line: number
} {
    if (body.length === 0) return { excerpt: '', offset: 0, matchOffset: 0, line: 1 }
    const last = terms.at(-1)
    const termSet = new Set(terms)
    const matches: { readonly index: number; readonly term: string }[] = []
    for (const match of body.matchAll(wordPattern)) {
        const folded = foldSearchText(match[0])
        if (termSet.has(folded) || (last !== undefined && folded.startsWith(last))) {
            matches.push({ index: match.index, term: folded })
            if (matches.length >= 200) break
        }
    }

    let anchor = 0
    if (matches.length > 0) {
        // Pick the window with the most distinct matched terms (breaking ties by earliest).
        let bestScore = -1
        for (let i = 0; i < matches.length; i += 1) {
            const start = matches[i]!.index
            const seen = new Set<string>()
            let count = 0
            for (
                let j = i;
                j < matches.length && matches[j]!.index - start <= windowChars;
                j += 1
            ) {
                seen.add(matches[j]!.term)
                count += 1
            }
            const score = seen.size * 10 + Math.min(count, 5)
            if (score > bestScore) {
                bestScore = score
                anchor = start
            }
        }
    }

    const start = Math.max(0, anchor - 60)
    const end = Math.min(body.length, start + windowChars)
    let line = 1
    for (let i = 0; i < start; i += 1) {
        if (body.charCodeAt(i) === 10) line += 1
    }
    const raw = body.slice(start, end).trim()
    const excerpt = `${start > 0 ? '…' : ''}${raw}${end < body.length ? '…' : ''}`
    return { excerpt, offset: start, matchOffset: anchor, line }
}

/** Slices a document around a 0-based `offset` or 1-based `line`. */
export function sliceSourceDocument(
    body: string,
    options: { readonly offset?: number; readonly line?: number; readonly maxChars?: number }
): {
    readonly text: string
    readonly offset: number
    readonly line: number
    readonly totalChars: number
    readonly truncated: boolean
} {
    const maxChars = Math.min(16_000, Math.max(200, options.maxChars ?? 8_000))
    let startOffset = 0
    if (typeof options.line === 'number' && Number.isFinite(options.line) && options.line > 1) {
        const targetLine = Math.floor(options.line)
        let currentLine = 1
        for (let i = 0; i < body.length; i += 1) {
            if (currentLine >= targetLine) {
                startOffset = i
                break
            }
            if (body.charCodeAt(i) === 10) currentLine += 1
        }
        if (currentLine < targetLine) startOffset = body.length
    } else if (
        typeof options.offset === 'number' &&
        Number.isFinite(options.offset) &&
        options.offset > 0
    ) {
        startOffset = Math.min(body.length, Math.floor(options.offset))
    }

    let line = 1
    for (let i = 0; i < startOffset; i += 1) {
        if (body.charCodeAt(i) === 10) line += 1
    }
    const end = Math.min(body.length, startOffset + maxChars)
    return {
        text: body.slice(startOffset, end),
        offset: startOffset,
        line,
        totalChars: body.length,
        truncated: end < body.length,
    }
}

export function createProjectSourceStore({ sql }: DatabaseHandle) {
    const postgres = sql.dialect === 'postgres'

    const listStmt = sql.statement<SourceRow, [string]>(
        `select ${sourceColumns} from "project_sources"
         where "project_id" = ?1 and "removed_at" is null
         order by "created_at" asc, "id" asc`
    )
    const getStmt = sql.statement<SourceRow, [string, string]>(
        `select ${sourceColumns} from "project_sources"
         where "project_id" = ?1 and "id" = ?2 and "removed_at" is null`
    )
    const getByIdStmt = sql.statement<SourceRow, [string]>(
        `select ${sourceColumns} from "project_sources" where "id" = ?1 and "removed_at" is null`
    )
    const usageStmt = sql.statement<
        {
            readonly source_count: number | string
            readonly document_count: number | string
            readonly total_chars: number | string
            readonly total_bytes: number | string
        },
        [string]
    >(
        `select
            (select count(*) from "project_sources" where "project_id" = ?1 and "removed_at" is null) as "source_count",
            coalesce(count(d."id"), 0) as "document_count",
            coalesce(sum(d."char_count"), 0) as "total_chars",
            coalesce(sum(d."byte_size"), 0) as "total_bytes"
         from "project_source_documents" d
         join "project_sources" s on s."id" = d."source_id" and s."removed_at" is null
         where d."project_id" = ?1`
    )
    const insertSourceStmt = sql.statement<
        never,
        [
            string,
            string,
            string,
            string,
            string | null,
            string | null,
            string | null,
            string,
            number | null,
            number | null,
            number,
            number,
            string,
            number,
            number,
            string | null,
            string | null,
        ]
    >(
        `insert into "project_sources" (
            "id", "project_id", "kind", "name", "address", "media_asset_id", "credential_id",
            "state", "failure_reason", "etag", "last_modified", "last_read_at", "next_refresh_at",
            "consecutive_failures", "document_count", "total_bytes", "created_by_actor_id",
            "created_at", "updated_at", "auto_named", "failure_code"
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?16, null, null, ?9, ?10, 0, ?11, ?12, ?13, ?14, ?14, ?15, ?17)`
    )
    const renameStmt = sql.statement<never, [string, string, string, number]>(
        `update "project_sources" set "name" = ?3, "auto_named" = 0, "updated_at" = ?4
         where "project_id" = ?1 and "id" = ?2`
    )
    const requestRefreshStmt = sql.statement<never, [string, string, number]>(
        `update "project_sources"
         set "state" = 'reading', "failure_reason" = null, "next_refresh_at" = ?3, "updated_at" = ?3
         where "project_id" = ?1 and "id" = ?2`
    )
    const hideStmt = sql.statement<never, [string, string, number]>(
        `update "project_sources" set "removed_at" = ?3
         where "project_id" = ?1 and "id" = ?2 and "removed_at" is null`
    )
    const takeBackStmt = sql.statement<never, [string, string, number, number]>(
        `update "project_sources"
         set "removed_at" = null,
             "next_refresh_at" = case when "state" = 'reading' then ?3 else "next_refresh_at" end
         where "project_id" = ?1 and "id" = ?2 and "removed_at" > ?4`
    )
    const eraseStmt = sql.statement<never, [number]>(
        `delete from "project_sources" where "removed_at" <= ?1`
    )
    const oursStmt = sql.statement<never, [string, string, number | null, string | null]>(
        `update "project_sources" set "ours_at" = ?3, "ours_by_actor_id" = ?4
         where "project_id" = ?1 and "id" = ?2 and "removed_at" is null`
    )
    const settleStmt = sql.statement<never, [string, string | null, number, string | null]>(
        `update "project_sources"
         set "read_from" = coalesce(?2, "read_from"),
             "ours_at" = case when ?3 = 1 then null else "ours_at" end,
             "ours_by_actor_id" = case when ?3 = 1 then null else "ours_by_actor_id" end,
             "name" = case when "auto_named" = 1 then coalesce(?4, "name") else "name" end
         where "id" = ?1`
    )
    const moveStmt = sql.statement<never, [string, string, string, string, number]>(
        `update "project_sources"
         set "address" = ?3, "ours_at" = null, "ours_by_actor_id" = null, "read_from" = null,
             "name" = case when "auto_named" = 1 then ?4 else "name" end,
             "etag" = null, "last_modified" = null, "last_read_at" = null, "state" = 'reading',
             "failure_reason" = null, "failure_code" = null, "consecutive_failures" = 0,
             "document_count" = 0, "total_bytes" = 0, "next_refresh_at" = ?5, "updated_at" = ?5
         where "project_id" = ?1 and "id" = ?2`
    )
    const dropDocsStmt = sql.statement<never, [string]>(
        `delete from "project_source_documents" where "source_id" = ?1`
    )
    const listDocMetaStmt = sql.statement<DocumentMetaRow, [string, string]>(
        `select "id", "source_id", "path", "address", "title", "char_count", "byte_size",
                "etag", "last_modified", "content_hash", "updated_at"
         from "project_source_documents"
         where "project_id" = ?1 and "source_id" = ?2
         order by "path" asc`
    )
    const listAllProjectDocsStmt = sql.statement<
        {
            readonly source_id: string
            readonly source_name: string
            readonly source_kind: string
            readonly credential_id: string | null
            readonly path: string
            readonly address: string
            readonly title: string
            readonly body: string
        },
        [string]
    >(
        `select d."source_id", s."name" as "source_name", s."kind" as "source_kind",s."credential_id",
                d."path", d."address", d."title", d."body"
         from "project_source_documents" d
         join "project_sources" s on s."id" = d."source_id" and s."removed_at" is null
         where d."project_id" = ?1
         order by s."name" asc, d."path" asc`
    )
    const dueStmt = sql.statement<SourceRow, [number, number]>(
        `select ${sourceColumns} from "project_sources"
         where "removed_at" is null and "next_refresh_at" is not null and "next_refresh_at" <= ?1
         order by "next_refresh_at" asc, "id" asc
         limit ?2`
    )
    const leaseStmt = sql.statement<never, [string, number, number]>(
        `update "project_sources"
         set "state" = 'reading', "next_refresh_at" = ?2, "updated_at" = ?3
         where "id" = ?1`
    )
    const recoverReadingStmt = sql.statement<never, [number]>(
        `update "project_sources"
         set "next_refresh_at" = ?1
         where "state" = 'reading' and ("next_refresh_at" is null or "next_refresh_at" > ?1)`
    )
    const upsertDocStmt = sql.statement<
        never,
        [
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            string,
            number,
            number,
            string | null,
            string | null,
            string,
            number,
        ]
    >(
        `insert into "project_source_documents" (
            "id", "project_id", "source_id", "path", "address", "title", "body", "terms",
            "char_count", "byte_size", "etag", "last_modified", "content_hash", "updated_at"
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
        on conflict ("source_id", "path") do update set
            "address" = excluded."address",
            "title" = excluded."title",
            "body" = excluded."body",
            "terms" = excluded."terms",
            "char_count" = excluded."char_count",
            "byte_size" = excluded."byte_size",
            "etag" = excluded."etag",
            "last_modified" = excluded."last_modified",
            "content_hash" = excluded."content_hash",
            "updated_at" = excluded."updated_at"
        where "project_source_documents"."content_hash" <> excluded."content_hash"
           or coalesce("project_source_documents"."etag", '') <> coalesce(excluded."etag", '')
           or coalesce("project_source_documents"."last_modified", '') <> coalesce(excluded."last_modified", '')`
    )
    const deleteDocByPathStmt = sql.statement<never, [string, string]>(
        `delete from "project_source_documents" where "source_id" = ?1 and "path" = ?2`
    )
    const markReadyStmt = sql.statement<
        never,
        [
            string,
            string,
            string | null,
            string | null,
            string | null,
            number,
            number | null,
            number,
            number,
            string | null,
        ]
    >(
        `update "project_sources"
         set "state" = ?2,
             "failure_code" = ?10,
             "failure_reason" = ?3,
             "etag" = ?4,
             "last_modified" = ?5,
             "last_read_at" = ?6,
             "next_refresh_at" = ?7,
             "consecutive_failures" = 0,
             "document_count" = ?8,
             "total_bytes" = ?9,
             "updated_at" = ?6
         where "id" = ?1`
    )
    const markUnchangedStmt = sql.statement<
        never,
        [string, string | null, string | null, number, number | null]
    >(
        `update "project_sources"
         set "state" = case when "failure_code" in ('partial', 'partial_project')
                 then 'partly_read' else 'ready' end,
             "failure_reason" = null,
             "failure_code" = case when "failure_code" in ('partial', 'partial_project')
                 then "failure_code" else null end,
             "etag" = ?2,
             "last_modified" = ?3,
             "last_read_at" = ?4,
             "next_refresh_at" = ?5,
             "consecutive_failures" = 0,
             "updated_at" = ?4
         where "id" = ?1`
    )
    const markFailedStmt = sql.statement<
        never,
        [string, string, number, number | null, number, string]
    >(
        `update "project_sources"
         set "state" = 'failed',
             "failure_reason" = ?2,
             "failure_code" = ?6,
             -- What was read in part is read whole the next time, not found unchanged.
             "etag" = case when "failure_code" in ('partial', 'partial_project')
                 then null else "etag" end,
             "last_modified" = case when "failure_code" in ('partial', 'partial_project')
                 then null else "last_modified" end,
             "consecutive_failures" = ?3,
             "next_refresh_at" = ?4,
             "updated_at" = ?5
         where "id" = ?1`
    )

    const searchAllStmt = postgres
        ? sql.statement<SearchHitRow, [string, string, string | null, number, string | null]>(
              `select d."id" as "document_id", d."source_id", s."name" as "source_name",
                      s."kind" as "source_kind",s."credential_id", d."path", d."address", d."title", d."body",
                      d."content_hash", s."address" as "source_address", s."read_from"
               from "project_source_documents" d
               join "project_sources" s on s."id" = d."source_id" and s."removed_at" is null
               where d."project_id" = ?1
                 and (cast(?3 as text) is null or d."source_id" = ?3)
                 and (cast(?5 as text) is null or s."kind" <> 'repository' or d."path" <> ?5)
                 and to_tsvector('simple', d."terms") @@ to_tsquery('simple', ?2)
               order by ts_rank_cd(to_tsvector('simple', d."terms"), to_tsquery('simple', ?2)) desc,
                        d."updated_at" desc, d."id" asc
               limit ?4`
          )
        : sql.statement<SearchHitRow, [string, string, string | null, number, string | null]>(
              `select d."id" as "document_id", d."source_id", s."name" as "source_name",
                      s."kind" as "source_kind",s."credential_id", d."path", d."address", d."title", d."body",
                      d."content_hash", s."address" as "source_address", s."read_from"
               from project_source_documents_fts fts
               join "project_source_documents" d on d.rowid = fts.rowid
               join "project_sources" s on s."id" = d."source_id" and s."removed_at" is null
               where d."project_id" = ?1
                 and (?3 is null or d."source_id" = ?3)
                 and (?5 is null or s."kind" <> 'repository' or d."path" <> ?5)
                 and project_source_documents_fts match ?2
               order by bm25(project_source_documents_fts) asc, d."updated_at" desc, d."id" asc
               limit ?4`
          )

    const readByIdStmt = sql.statement<ReadDocRow, [string, string]>(
        `select d."id" as "document_id", d."source_id", s."name" as "source_name",
                s."kind" as "source_kind",s."credential_id", d."path", d."address", d."title", d."body",
                d."content_hash", s."address" as "source_address", s."read_from"
         from "project_source_documents" d
         join "project_sources" s on s."id" = d."source_id" and s."removed_at" is null
         where d."project_id" = ?1 and d."id" = ?2`
    )
    const readBySourcePathStmt = sql.statement<ReadDocRow, [string, string, string]>(
        `select d."id" as "document_id", d."source_id", s."name" as "source_name",
                s."kind" as "source_kind",s."credential_id", d."path", d."address", d."title", d."body",
                d."content_hash", s."address" as "source_address", s."read_from"
         from "project_source_documents" d
         join "project_sources" s on s."id" = d."source_id" and s."removed_at" is null
         where d."project_id" = ?1 and d."source_id" = ?2 and d."path" = ?3`
    )
    const readByAddressStmt = sql.statement<ReadDocRow, [string, string]>(
        `select d."id" as "document_id", d."source_id", s."name" as "source_name",
                s."kind" as "source_kind",s."credential_id", d."path", d."address", d."title", d."body",
                d."content_hash", s."address" as "source_address", s."read_from"
         from "project_source_documents" d
         join "project_sources" s on s."id" = d."source_id" and s."removed_at" is null
         where d."project_id" = ?1 and d."address" = ?2
         limit 1`
    )

    /** Where a source was really read, and what it calls itself. A place that changed is nobody's. */
    async function settle(
        source: SourceRow,
        readFrom: string | null,
        suggestedName: string | null
    ): Promise<void> {
        const known = readFromOf(source.kind, source.address, source.read_from)
        const moved = readFrom !== null && known !== null && readFrom !== known
        await settleStmt.run(source.id, readFrom, moved ? 1 : 0, suggestedName)
    }

    return {
        // Compare locally, without returning the matching passage to a bot or a log.
        async containsPrivateText(projectId: string, text: string) {
            // A key counts when it is written in the repository: a version, a tag or an identifier
            // may look like one too.
            const keys = text
                .split(/[\s"'`()[\]{}<>,;]+/u)
                .filter(token => looksLikeAssistantMemoryCredential(token))
            const words = searchTextTerms(text)
            if (words.length < 12 && keys.length === 0) return false
            // The index already stores folded words in order. Match whole words within one field.
            const passages = new Set<string>()
            for (let i = 0; i <= words.length - 12; i++)
                passages.add(words.slice(i, i + 12).join(' '))
            const docs = sql.statement<{
                body: string
                terms: string
                title: string
                path: string
            }>(
                `select ${keys.length === 0 ? "'' as body" : 'd.body'},d.terms,d.title,d.path from project_source_documents d join project_sources s on s.id=d.source_id where s.project_id=?1 and s.credential_id is not null`
            )
            // Search in bounded batches so even a long draft stays below regexp size limits.
            const phrases = [...passages]
            const patterns: RegExp[] = []
            for (let i = 0; i < phrases.length; i += 128)
                patterns.push(
                    new RegExp('(?:^| )(?:' + phrases.slice(i, i + 128).join('|') + ')(?: |$)')
                )
            for await (const doc of docs.iterate(projectId)) {
                if (keys.some(key => doc.body.includes(key))) return true
                const title = searchTextTerms(doc.title).join(' ')
                const path = searchTextTerms(doc.path).join(' ')
                const body = doc.terms
                    .slice([title, path].filter(Boolean).join(' ').length)
                    .trimStart()
                if (
                    patterns.some(
                        pattern => pattern.test(body) || pattern.test(title) || pattern.test(path)
                    )
                )
                    return true
            }
            return false
        },
        async list(projectId: string): Promise<ProjectSource[]> {
            return (await listStmt.all(projectId)).map(presentSource)
        },

        async removedName(projectId: string, id: string, since: number) {
            const row = await sql
                .statement<{ name: string }, [string, string, number]>(
                    'select name from project_sources where project_id = ?1 and id = ?2 and removed_at > ?3'
                )
                .get(projectId, id, since)
            return row?.name ?? null
        },
        async get(projectId: string, sourceId: string): Promise<ProjectSource | null> {
            const row = await getStmt.get(projectId, sourceId)
            return row === null ? null : presentSource(row)
        },

        async getById(sourceId: string): Promise<ProjectSource | null> {
            const row = await getByIdStmt.get(sourceId)
            return row === null ? null : presentSource(row)
        },

        async projectUsage(projectId: string): Promise<{
            readonly sourceCount: number
            readonly documentCount: number
            readonly totalChars: number
            readonly totalBytes: number
        }> {
            const row = await usageStmt.get(projectId)
            return {
                sourceCount: Number(row?.source_count ?? 0),
                documentCount: Number(row?.document_count ?? 0),
                totalChars: Number(row?.total_chars ?? 0),
                totalBytes: Number(row?.total_bytes ?? 0),
            }
        },

        async create(input: CreateProjectSourceInput): Promise<ProjectSource> {
            // Written or sent once: there is nowhere to read it again.
            const given = input.kind === 'note' ? (input.noteText ?? '') : (input.fileText ?? null)
            const isNote = given !== null
            const noteBody = cleanBody(given ?? '')
            const noteBytes = isNote ? Buffer.byteLength(noteBody, 'utf8') : 0
            const parts =
                input.kind === 'file' &&
                input.fileDocuments !== undefined &&
                input.fileDocuments.length > 0
                    ? input.fileDocuments.map(part => ({
                          path: part.path,
                          title: part.title,
                          body: cleanBody(part.body),
                      }))
                    : undefined
            const instant = isNote || parts !== undefined
            const partial = parts !== undefined && input.filePartial === true
            const partsBytes =
                parts === undefined
                    ? 0
                    : parts.reduce((sum, part) => sum + Buffer.byteLength(part.body, 'utf8'), 0)
            await sql.transaction(async () => {
                if (input.credentialId != null) {
                    // Serialize connected adds per project across servers, then recheck
                    // the count and the address inside the transaction: the check in the
                    // route ran earlier, outside any lock, so two tabs could both pass it.
                    if (sql.dialect === 'postgres')
                        await sql
                            .statement('select id from projects where id=?1 for update')
                            .get(input.projectId)
                    const held = await sql
                        .statement(
                            "update project_services set state=state where id=?1 and project_id=?2 and state='active' and service=?3 and (service='github' or connected_by=?4)"
                        )
                        .run(
                            input.credentialId,
                            input.projectId,
                            serviceOfSource(input),
                            input.createdByActorId
                        )
                    if (!held.changes) throw new Error('Connection unavailable')
                    const existing = await sql
                        .statement<{ address: string | null }>(
                            'select "address" from "project_sources" where "project_id"=?1 and "removed_at" is null'
                        )
                        .all(input.projectId)
                    if (existing.length >= projectSourceLimits.maxSourcesPerProject)
                        throw new Error('source_limit_reached')
                    if (input.address != null) {
                        const drive = serviceOfSource(input) === 'google-drive'
                        const wanted = drive ? input.address : input.address.toLowerCase()
                        const duplicate = existing.some(row =>
                            drive ? row.address === wanted : row.address?.toLowerCase() === wanted
                        )
                        if (duplicate) throw new Error('source_exists')
                    }
                }
                await insertSourceStmt.run(
                    input.id,
                    input.projectId,
                    input.kind,
                    input.name.trim(),
                    input.address ?? null,
                    input.mediaAssetId ?? null,
                    input.credentialId ?? null,
                    instant ? (partial ? 'partly_read' : 'ready') : 'reading',
                    instant ? input.now : null,
                    instant ? null : input.now,
                    parts !== undefined ? parts.length : isNote ? 1 : 0,
                    parts !== undefined ? partsBytes : noteBytes,
                    input.createdByActorId,
                    input.now,
                    input.autoNamed === true ? 1 : 0,
                    partial ? 'Partly read: the source is too large to be read whole.' : null,
                    partial ? 'partial' : null
                )
                if (isNote) {
                    const address = `${input.kind}://${input.id}`
                    const path = input.kind === 'note' ? 'note.md' : 'file.md'
                    const title = input.name.trim()
                    const terms = buildSearchTerms(title, path, noteBody)
                    await upsertDocStmt.run(
                        `${input.id}-doc`,
                        input.projectId,
                        input.id,
                        path,
                        address,
                        title,
                        noteBody,
                        terms,
                        noteBody.length,
                        noteBytes,
                        null,
                        null,
                        hashBody(title, address, noteBody),
                        input.now
                    )
                }
                if (parts !== undefined) {
                    for (const [index, part] of parts.entries()) {
                        const address =
                            parts.length === 1
                                ? `${input.kind}://${input.id}`
                                : `${input.kind}://${input.id}#${index + 1}`
                        const bytes = Buffer.byteLength(part.body, 'utf8')
                        await upsertDocStmt.run(
                            index === 0 ? `${input.id}-doc` : `${input.id}-doc-${index + 1}`,
                            input.projectId,
                            input.id,
                            part.path,
                            address,
                            part.title,
                            part.body,
                            buildSearchTerms(part.title, part.path, part.body),
                            part.body.length,
                            bytes,
                            null,
                            null,
                            hashBody(part.title, address, part.body),
                            input.now
                        )
                    }
                }
            }, 'immediate')
            const created = await getStmt.get(input.projectId, input.id)
            if (created === null) throw new Error('Created project source disappeared')
            return presentSource(created)
        },

        async rename(
            projectId: string,
            sourceId: string,
            name: string,
            now: number
        ): Promise<ProjectSource | null> {
            const trimmed = name.trim()
            await renameStmt.run(projectId, sourceId, trimmed, now)
            const row = await getStmt.get(projectId, sourceId)
            return row === null ? null : presentSource(row)
        },

        async updateNote(
            projectId: string,
            sourceId: string,
            input: {
                readonly name?: string
                readonly text?: string
                readonly clearOurs?: boolean
                readonly now: number
            }
        ): Promise<ProjectSource | null> {
            let updated: SourceRow | null = null
            await sql.transaction(async () => {
                const existing = await getStmt.get(projectId, sourceId)
                if (existing === null || existing.kind !== 'note') return
                const name = input.name !== undefined ? input.name.trim() : existing.name
                if (input.name !== undefined) {
                    await renameStmt.run(projectId, sourceId, name, input.now)
                }
                if (input.text !== undefined) {
                    const body = cleanBody(input.text)
                    const byteSize = Buffer.byteLength(body, 'utf8')
                    const address = `note://${sourceId}`
                    const path = 'note.md'
                    const terms = buildSearchTerms(name, path, body)
                    await upsertDocStmt.run(
                        `${sourceId}-doc`,
                        projectId,
                        sourceId,
                        path,
                        address,
                        name,
                        body,
                        terms,
                        body.length,
                        byteSize,
                        null,
                        null,
                        hashBody(name, address, body),
                        input.now
                    )
                    await markReadyStmt.run(
                        sourceId,
                        'ready',
                        null,
                        null,
                        null,
                        input.now,
                        null,
                        1,
                        byteSize,
                        null
                    )
                    if (input.clearOurs === true)
                        await oursStmt.run(projectId, sourceId, null, null)
                }
                updated = await getStmt.get(projectId, sourceId)
            }, 'immediate')
            return updated === null ? null : presentSource(updated)
        },

        async requestRefresh(
            projectId: string,
            sourceId: string,
            now: number
        ): Promise<ProjectSource | null> {
            const existing = await getStmt.get(projectId, sourceId)
            if (existing === null) return null
            if (existing.address === null && existing.media_asset_id === null)
                return presentSource(existing)
            await requestRefreshStmt.run(projectId, sourceId, now)
            const row = await getStmt.get(projectId, sourceId)
            return row === null ? null : presentSource(row)
        },

        /** Hides a source at once. `eraseRemoved` erases it once it can no longer be taken back. */
        async remove(projectId: string, sourceId: string, now: number): Promise<boolean> {
            return (await hideStmt.run(projectId, sourceId, now)).changes > 0
        },

        /** Takes back a source removed after `since`; null when it is gone. */
        async restore(
            projectId: string,
            sourceId: string,
            now: number,
            since: number
        ): Promise<ProjectSource | null> {
            if ((await takeBackStmt.run(projectId, sourceId, now, since)).changes === 0) return null
            const row = await getStmt.get(projectId, sourceId)
            return row === null ? null : presentSource(row)
        },

        /** Erases what was removed until a moment, with every copy of it. */
        async eraseRemoved(until: number): Promise<number> {
            return (await eraseStmt.run(until)).changes
        },

        /** Says whether everything in a source is written by the people of the project. */
        async setOurs(
            projectId: string,
            sourceId: string,
            ours: { readonly actorId: string; readonly at: number } | null
        ): Promise<ProjectSource | null> {
            const existing = await getStmt.get(projectId, sourceId)
            if (existing === null) return null
            // Said twice, it keeps who said it first.
            if (ours === null || existing.ours_at === null)
                await oursStmt.run(projectId, sourceId, ours?.at ?? null, ours?.actorId ?? null)
            const row = await getStmt.get(projectId, sourceId)
            return row === null ? null : presentSource(row)
        },

        /** Gives a source another address: nothing said or read of the old one holds. */
        async move(
            projectId: string,
            sourceId: string,
            input: { readonly address: string; readonly name: string; readonly now: number }
        ): Promise<ProjectSource | null> {
            await sql.transaction(async () => {
                if ((await getStmt.get(projectId, sourceId))?.credential_id !== null) return
                await dropDocsStmt.run(sourceId)
                await moveStmt.run(projectId, sourceId, input.address, input.name, input.now)
            }, 'immediate')
            const row = await getStmt.get(projectId, sourceId)
            return row === null ? null : presentSource(row)
        },

        /** The pages behind references, as they are now. What is gone is left out. */
        async pages(reads: readonly SourceRead[]): Promise<SourcePage[]> {
            const pages: SourcePage[] = []
            for (const read of reads.slice(0, 60)) {
                const row = await readByIdStmt.get(read.projectId, read.documentId)
                if (row === null || row.source_id !== read.sourceId) continue
                const kind = row.source_kind as ProjectSourceKind
                const unchanged = row.content_hash === read.hash
                pages.push({
                    id: row.document_id,
                    projectId: read.projectId,
                    sourceId: row.source_id,
                    sourceName: row.source_name,
                    kind,
                    title: row.title,
                    address: kind === 'file' || kind === 'note' ? null : row.address,
                    passage: unchanged
                        ? plainPassage(
                              row.body.slice(
                                  read.offset,
                                  read.offset + Math.min(read.length, passageMax)
                              )
                          )
                        : '',
                    opened: read.opened,
                    ...(row.credential_id !== null || kind === 'file' ? { private: true } : {}),
                    ...(unchanged
                        ? { offset: read.offset, length: Math.min(read.length, passageMax) }
                        : {}),
                })
            }
            return pages
        },

        async listDocuments(
            projectId: string,
            sourceId: string
        ): Promise<readonly Omit<ProjectSourceDocument, 'body' | 'projectId'>[]> {
            const rows = await listDocMetaStmt.all(projectId, sourceId)
            return rows.map(row => ({
                id: row.id,
                sourceId: row.source_id,
                path: row.path,
                address: row.address,
                title: row.title,
                charCount: Number(row.char_count),
                byteSize: Number(row.byte_size),
                etag: row.etag,
                lastModified: row.last_modified,
                contentHash: row.content_hash,
                updatedAt: Number(row.updated_at),
            }))
        },

        /** One document copy with its words, for reading inside Postdot. */
        async document(
            projectId: string,
            sourceId: string,
            documentId: string
        ): Promise<ProjectSourceDocument | null> {
            const row = await sql
                .statement<
                    {
                        id: string
                        source_id: string
                        path: string
                        address: string
                        title: string
                        body: string
                        char_count: number | string
                        byte_size: number | string
                        etag: string | null
                        last_modified: string | null
                        content_hash: string
                        updated_at: number | string
                    },
                    [string, string, string]
                >(
                    `select d."id", d."source_id", d."path", d."address", d."title", d."body",
                d."char_count", d."byte_size", d."etag", d."last_modified", d."content_hash", d."updated_at"
         from "project_source_documents" d
         join "project_sources" s on s."id" = d."source_id" and s."removed_at" is null
         where d."project_id" = ?1 and d."source_id" = ?2 and d."id" = ?3`
                )
                .get(projectId, sourceId, documentId)
            if (!row) return null
            return {
                id: row.id,
                projectId,
                sourceId: row.source_id,
                path: row.path,
                address: row.address,
                title: row.title,
                body: row.body,
                charCount: Number(row.char_count),
                byteSize: Number(row.byte_size),
                etag: row.etag,
                lastModified: row.last_modified,
                contentHash: row.content_hash,
                updatedAt: Number(row.updated_at),
            }
        },

        /** The words of a note, to write over them. */
        async noteText(projectId: string, sourceId: string): Promise<string | null> {
            return (await readBySourcePathStmt.get(projectId, sourceId, 'note.md'))?.body ?? null
        },

        async listAllProjectDocuments(projectId: string) {
            const rows = await listAllProjectDocsStmt.all(projectId)
            return rows.map(row => ({
                sourceId: row.source_id,
                sourceName: row.source_name,
                sourceKind: row.source_kind as ProjectSourceKind,
                private: row.credential_id !== null,
                path: row.path,
                address: row.address,
                title: row.title,
                body: row.body,
            }))
        },

        async claimDue(now: number, limit: number, leaseMs: number): Promise<ProjectSource[]> {
            const claimed: ProjectSource[] = []
            await sql.transaction(async () => {
                const rows = await dueStmt.all(now, limit)
                for (const row of rows) {
                    await leaseStmt.run(row.id, now + leaseMs, now)
                    claimed.push(
                        presentSource({
                            ...row,
                            state: 'reading',
                            next_refresh_at: now + leaseMs,
                            updated_at: now,
                        })
                    )
                }
            }, 'immediate')
            return claimed
        },

        async recoverReadingOnStartup(now: number): Promise<number> {
            const result = await recoverReadingStmt.run(now)
            return result.changes
        },

        async replaceDocuments(input: {
            readonly projectId: string
            readonly sourceId: string
            readonly documents: readonly UpsertSourceDocumentInput[]
            readonly etag: string | null
            readonly lastModified: string | null
            readonly readAt: number
            readonly nextRefreshAt: number | null
            readonly state?: 'ready' | 'partly_read'
            readonly failureReason?: string | null
            readonly problem?: ProjectSourceProblem | null
            /** Where it was really read, as `sourcePlace` names it. */
            readonly readFrom?: string | null
            /** What the source calls itself: its name while nobody chose one. */
            readonly suggestedName?: string | null
        }): Promise<ProjectSource | null> {
            let result: SourceRow | null = null
            await sql.transaction(async () => {
                const existingSource = await getStmt.get(input.projectId, input.sourceId)
                if (existingSource === null) return
                const existingDocs = await listDocMetaStmt.all(input.projectId, input.sourceId)
                const keepPaths = new Set(input.documents.map(doc => doc.path))
                for (const oldDoc of existingDocs) {
                    if (!keepPaths.has(oldDoc.path)) {
                        await deleteDocByPathStmt.run(input.sourceId, oldDoc.path)
                    }
                }
                let totalBytes = 0
                for (const doc of input.documents) {
                    const body = cleanBody(doc.body)
                    const byteSize = Buffer.byteLength(body, 'utf8')
                    totalBytes += byteSize
                    const terms = buildSearchTerms(doc.title, doc.path, body)
                    await upsertDocStmt.run(
                        doc.id,
                        input.projectId,
                        input.sourceId,
                        doc.path,
                        doc.address,
                        doc.title,
                        body,
                        terms,
                        body.length,
                        byteSize,
                        doc.etag ?? null,
                        doc.lastModified ?? null,
                        hashBody(doc.title, doc.address, body),
                        input.readAt
                    )
                }
                await markReadyStmt.run(
                    input.sourceId,
                    input.state ?? 'ready',
                    input.failureReason ?? null,
                    input.etag,
                    input.lastModified,
                    input.readAt,
                    input.nextRefreshAt,
                    input.documents.length,
                    totalBytes,
                    input.problem ?? null
                )
                await settle(existingSource, input.readFrom ?? null, input.suggestedName ?? null)
                result = await getStmt.get(input.projectId, input.sourceId)
            }, 'immediate')
            return result === null ? null : presentSource(result)
        },

        async recordUnchanged(input: {
            readonly sourceId: string
            readonly etag: string | null
            readonly lastModified: string | null
            readonly readAt: number
            readonly nextRefreshAt: number | null
            readonly readFrom?: string | null
        }): Promise<void> {
            await sql.transaction(async () => {
                const existing = await getByIdStmt.get(input.sourceId)
                if (existing === null) return
                await markUnchangedStmt.run(
                    input.sourceId,
                    input.etag,
                    input.lastModified,
                    input.readAt,
                    input.nextRefreshAt
                )
                await settle(existing, input.readFrom ?? null, null)
            }, 'immediate')
        },

        async recordFailure(input: {
            readonly sourceId: string
            readonly reason: string
            readonly at: number
            readonly nextRefreshAt: number | null
            readonly failures: number
            readonly problem?: ProjectSourceProblem
        }): Promise<void> {
            await markFailedStmt.run(
                input.sourceId,
                input.reason,
                input.failures,
                input.nextRefreshAt,
                input.at,
                input.problem ?? 'unknown'
            )
        },

        async search(
            projectId: string,
            query: string,
            options: {
                readonly sourceId?: string
                readonly limit?: number
                /** The path that holds the issues of a repository, to leave them out. */
                readonly without?: string
            } = {}
        ): Promise<ProjectSourceSearchHit[]> {
            const terms = searchTextTerms(query)
            if (terms.length === 0) return []
            const limit = Math.min(20, Math.max(1, options.limit ?? 8))
            const sourceId = options.sourceId ?? null
            const without = options.without ?? null
            const andQuery = buildFtsQuery(terms, postgres, 'and')
            let rows = await searchAllStmt.all(projectId, andQuery, sourceId, limit, without)
            if (rows.length === 0 && terms.length > 1) {
                const orQuery = buildFtsQuery(terms, postgres, 'or')
                rows = await searchAllStmt.all(projectId, orQuery, sourceId, limit, without)
            }
            return rows.map(row => {
                const passage = extractSourcePassage(row.body, terms)
                const page = sourcePageAtOffset(row.body, passage.matchOffset, row.path)
                return {
                    documentId: row.document_id,
                    sourceId: row.source_id,
                    sourceName: row.source_name,
                    sourceKind: row.source_kind as ProjectSourceKind,
                    path: row.path,
                    address: row.address,
                    title: row.title,
                    excerpt: stripSourcePageMarkers(passage.excerpt),
                    offset: passage.offset,
                    line: passage.line,
                    ...(page === undefined ? {} : { page }),
                    length: passage.excerpt.length,
                    contentHash: row.content_hash,
                    ...(row.credential_id === null ? {} : { private: true }),
                    place: placeOfDocument(row),
                }
            })
        },

        async readDocument(
            projectId: string,
            input: {
                readonly documentId?: string
                readonly sourceId?: string
                readonly path?: string
                readonly address?: string
                readonly offset?: number
                readonly line?: number
                readonly maxChars?: number
            }
        ): Promise<ProjectSourceReadResult | null> {
            let row: ReadDocRow | null = null
            if (input.documentId !== undefined) {
                row = await readByIdStmt.get(projectId, input.documentId)
            } else if (input.sourceId !== undefined && input.path !== undefined) {
                row = await readBySourcePathStmt.get(projectId, input.sourceId, input.path)
            } else if (input.address !== undefined) {
                row = await readByAddressStmt.get(projectId, input.address)
            }
            if (row === null) return null
            const slice = sliceSourceDocument(row.body, {
                ...(input.offset === undefined ? {} : { offset: input.offset }),
                ...(input.line === undefined ? {} : { line: input.line }),
                ...(input.maxChars === undefined ? {} : { maxChars: input.maxChars }),
            })
            const page = sourcePageAtOffset(row.body, slice.offset, row.path)
            return {
                documentId: row.document_id,
                sourceId: row.source_id,
                sourceName: row.source_name,
                path: row.path,
                address: row.address,
                title: row.title,
                contentHash: row.content_hash,
                ...(row.credential_id === null ? {} : { private: true }),
                place: placeOfDocument(row),
                ...(page === undefined ? {} : { page }),
                ...slice,
                text: stripSourcePageMarkers(slice.text),
            }
        },
    }
}

export type ProjectSourceStore = ReturnType<typeof createProjectSourceStore>
