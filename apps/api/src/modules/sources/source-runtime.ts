import {
    projectSourceLimits,
    sourceRemovalGraceMs,
    type ProjectSource,
    type ProjectSourceLimits,
    type ProjectSourceProblem,
    projectServiceNames,
    serviceOfSource,
} from '@postdot/core'
import type { MediaAssetStore, ProjectSourceStore, UpsertSourceDocumentInput } from '@postdot/db'
import type { MediaStore } from '@postdot/media'

import { FileSourceError, readFileSource } from './file-reader'
import type { GitHubService } from './github'
import type { DriveService } from './google-drive'
import type { NotionService } from './notion'
import { readRepositorySource } from './repo-reader'
import { ServiceError } from './service'
import { readPageSource, readSiteSource, type ExistingDocumentValidator } from './site-reader'
import type { SlackService } from './slack'
import { SourceHttpError, type SourceHttpClient } from './source-http'
import { ArchiveSecurityError } from './tar-stream'

/**
 * Leader-only background runtime that keeps project sources' reading copies fresh.
 *
 * - Spreads work (processes a small batch per tick, one source at a time).
 * - Survives a restart: on startup, resets any source left in `reading` state so
 *   interrupted reads resume immediately.
 * - Enforces per-project document and character ceilings alongside per-source caps.
 * - Uses conditional requests (`If-None-Match`, `If-Modified-Since`) and backs off
 *   exponentially on failures with plain human-readable reasons.
 */

export interface SourceRuntimeOptions {
    readonly store: ProjectSourceStore
    readonly github?: GitHubService
    readonly drive?: DriveService
    readonly slack?: SlackService
    readonly notion?: NotionService
    readonly http: SourceHttpClient
    readonly mediaAssets?: Pick<MediaAssetStore, 'getAsset'>
    readonly mediaStore?: MediaStore
    readonly limits?: Partial<ProjectSourceLimits>
    readonly pollIntervalMs?: number
    readonly batchSize?: number
    readonly now?: () => number
    readonly newId?: () => string
    readonly onError?: (error: unknown, context: { readonly sourceId?: string }) => void
    /** Called after a source finishes reading (ready, partly_read, unchanged or failed). */
    readonly onSourceFinished?: (source: ProjectSource) => void
}

export interface SourceRefreshReport {
    readonly ranAt: number
    readonly claimed: number
    readonly updated: number
    readonly unchanged: number
    readonly failed: number
}

function plainFailureReason(error: unknown, maxLength: number): string {
    if (
        error instanceof SourceHttpError ||
        error instanceof ArchiveSecurityError ||
        error instanceof FileSourceError
    ) {
        return error.message.slice(0, maxLength)
    }
    if (error instanceof Error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError') {
            return 'Reading this source took too long.'
        }
        return error.message.slice(0, maxLength)
    }
    return 'This source could not be read.'
}

const problems: Readonly<Record<string, ProjectSourceProblem>> = {
    invalid_url: 'blocked',
    blocked: 'blocked',
    not_found: 'missing',
    refused: 'refused',
    unsupported: 'unsupported',
    too_large: 'too_large',
    too_many_redirects: 'unreachable',
    unavailable: 'unreachable',
    empty: 'empty',
}

function problemOf(source: ProjectSource, error: unknown): ProjectSourceProblem {
    if (error instanceof SourceHttpError)
        return source.kind === 'repository' && error.code === 'not_found'
            ? 'repository_missing'
            : (problems[error.code] ?? 'unknown')
    if (error instanceof FileSourceError)
        return error.code === 'not_found' ? 'file_missing' : error.code
    if (error instanceof ArchiveSecurityError) return 'unreadable'
    if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))
        return 'unreachable'
    return 'unknown'
}

export function createSourceRuntime(options: SourceRuntimeOptions) {
    const limits: ProjectSourceLimits = { ...projectSourceLimits, ...options.limits }
    const now = options.now ?? Date.now
    const newId = options.newId ?? (() => crypto.randomUUID())
    const pollIntervalMs = options.pollIntervalMs ?? 15_000
    const batchSize = options.batchSize ?? 2

    let timer: ReturnType<typeof setInterval> | undefined
    let running: Promise<SourceRefreshReport> | undefined
    let stopped = false
    let activeAbort: AbortController | undefined

    function backoffMs(failures: number): number {
        const steps = Math.max(0, failures - 1)
        return Math.min(limits.maxBackoffMs, limits.baseBackoffMs * 2 ** Math.min(steps, 6))
    }

    async function enforceProjectCeilings(
        source: ProjectSource,
        incoming: readonly UpsertSourceDocumentInput[]
    ): Promise<UpsertSourceDocumentInput[]> {
        const usage = await options.store.projectUsage(source.projectId)
        const existingDocs = await options.store.listDocuments(source.projectId, source.id)
        const ownDocs = existingDocs.length
        const ownChars = existingDocs.reduce((sum, doc) => sum + doc.charCount, 0)

        const otherDocs = Math.max(0, usage.documentCount - ownDocs)
        const otherChars = Math.max(0, usage.totalChars - ownChars)
        const maxDocsAllowed = Math.max(0, limits.maxDocumentsPerProject - otherDocs)
        const maxCharsAllowed = Math.max(0, limits.maxCharsPerProject - otherChars)

        const capped: UpsertSourceDocumentInput[] = []
        let usedChars = 0
        for (const doc of incoming) {
            if (capped.length >= Math.min(limits.maxDocumentsPerSource, maxDocsAllowed)) break
            const body = doc.body.slice(0, limits.maxCharsPerDocument)
            if (usedChars + body.length > maxCharsAllowed) {
                const room = maxCharsAllowed - usedChars
                if (room < 100) break
                capped.push({ ...doc, body: body.slice(0, room) })
                break
            }
            capped.push({ ...doc, body })
            usedChars += body.length
        }
        return capped
    }

    /** Whether it was read whole, and what kept it from being. */
    function outcome(partial: boolean, projectFull: boolean, reason?: string | null) {
        if (!partial && !projectFull) return {}
        return {
            state: 'partly_read' as const,
            problem: projectFull ? ('partial_project' as const) : ('partial' as const),
            failureReason: projectFull
                ? 'Partly read: the sources of this project reached their limit.'
                : (reason ?? 'Partly read: the source is too large to be read whole.'),
        }
    }

    async function refreshSource(source: ProjectSource): Promise<'updated' | 'unchanged'> {
        const at = now()
        const timeout = AbortSignal.timeout(limits.sourceRefreshTimeoutMs)
        const signal =
            activeAbort === undefined ? timeout : AbortSignal.any([activeAbort.signal, timeout])

        if (source.kind === 'note') {
            await options.store.recordUnchanged({
                sourceId: source.id,
                etag: null,
                lastModified: null,
                readAt: at,
                nextRefreshAt: null,
            })
            return 'unchanged'
        }

        if (source.kind === 'file') {
            if (
                source.mediaAssetId === null ||
                options.mediaAssets === undefined ||
                options.mediaStore === undefined
            ) {
                throw new FileSourceError('not_found', 'The media library file is not available.')
            }
            const read = await readFileSource({
                projectId: source.projectId,
                sourceId: source.id,
                mediaAssetId: source.mediaAssetId,
                subjectId: source.createdByActorId,
                mediaAssets: options.mediaAssets,
                mediaStore: options.mediaStore,
                limits,
                newId,
                signal,
            })
            const documents = await enforceProjectCeilings(source, read.documents)
            await options.store.replaceDocuments({
                projectId: source.projectId,
                sourceId: source.id,
                documents,
                etag: null,
                lastModified: null,
                readAt: now(),
                nextRefreshAt: null,
                ...outcome(read.partial, documents.length < read.documents.length),
            })
            return 'updated'
        }

        if (source.address === null) {
            throw new SourceHttpError('invalid_url', 'This source has no address.')
        }

        if (source.kind === 'page' && source.credentialId !== null) {
            const reader =
                serviceOfSource(source) === 'slack'
                    ? options.slack
                    : serviceOfSource(source) === 'google-drive'
                      ? options.drive
                      : options.notion
            if (!reader) throw new ServiceError('reconnect')
            const read = await reader.read(
                source.projectId,
                source.credentialId,
                source.address,
                limits,
                newId,
                signal
            )
            const documents = await enforceProjectCeilings(source, read.documents)
            await options.store.replaceDocuments({
                projectId: source.projectId,
                sourceId: source.id,
                documents,
                etag: null,
                lastModified: null,
                readAt: now(),
                nextRefreshAt: now() + limits.defaultRefreshIntervalMs,
                ...outcome(
                    read.partial,
                    documents.length < read.documents.length ||
                        documents.some(
                            (doc, i) => doc.body.length !== read.documents[i]?.body.length
                        )
                ),
                readFrom: new URL(source.address).hostname,
            })
            return 'updated'
        }
        if (source.kind === 'page') {
            const read = await readPageSource(options.http, source.address, {
                etag: source.etag,
                lastModified: source.lastModified,
                limits,
                newId,
                signal,
            })
            if (read.unchanged) {
                await options.store.recordUnchanged({
                    sourceId: source.id,
                    etag: read.etag,
                    lastModified: read.lastModified,
                    readAt: now(),
                    nextRefreshAt: now() + limits.defaultRefreshIntervalMs,
                    readFrom: read.readFrom,
                })
                return 'unchanged'
            }
            const documents = await enforceProjectCeilings(
                source,
                read.document === undefined ? [] : [read.document]
            )
            await options.store.replaceDocuments({
                projectId: source.projectId,
                sourceId: source.id,
                documents,
                etag: read.etag,
                lastModified: read.lastModified,
                readAt: now(),
                nextRefreshAt: now() + limits.defaultRefreshIntervalMs,
                ...outcome(false, documents.length < 1),
                readFrom: read.readFrom,
                suggestedName: read.suggestedName ?? null,
            })
            return 'updated'
        }

        if (source.kind === 'site') {
            const existingDocs = await options.store.listAllProjectDocuments(source.projectId)
            const existingMeta = await options.store.listDocuments(source.projectId, source.id)
            const metaByPath = new Map(existingMeta.map(m => [m.path, m]))
            const existingByAddress = new Map<string, ExistingDocumentValidator>()
            for (const doc of existingDocs) {
                if (doc.sourceId !== source.id) continue
                const meta = metaByPath.get(doc.path)
                if (meta === undefined) continue
                existingByAddress.set(doc.address, {
                    id: meta.id,
                    path: doc.path,
                    address: doc.address,
                    etag: meta.etag,
                    lastModified: meta.lastModified,
                    title: doc.title,
                    body: doc.body,
                })
            }
            const read = await readSiteSource(options.http, source.address, {
                existingByAddress,
                limits,
                newId,
                signal,
            })
            // This server is stopping: whoever starts next reads the whole site.
            if (activeAbort?.signal.aborted) throw new Error('Stopped')
            const documents = await enforceProjectCeilings(source, read.documents)
            await options.store.replaceDocuments({
                projectId: source.projectId,
                sourceId: source.id,
                documents,
                etag: null,
                lastModified: null,
                readAt: now(),
                nextRefreshAt: now() + limits.defaultRefreshIntervalMs,
                ...outcome(read.partial, documents.length < read.documents.length),
                readFrom: read.readFrom,
                suggestedName: read.suggestedName,
            })
            return 'updated'
        }

        // repository
        const address = source.address
        const readRepo = (client: SourceHttpClient) =>
            readRepositorySource(client, address, {
                etag: source.etag,
                lastModified: source.lastModified,
                limits,
                newId,
                signal,
            })
        if (source.credentialId !== null && !options.github) throw new ServiceError('reconnect')
        const read =
            source.credentialId === null
                ? await readRepo(options.http)
                : await options.github!.read(
                      source.projectId,
                      source.credentialId,
                      options.http,
                      readRepo
                  )
        if (read.unchanged) {
            await options.store.recordUnchanged({
                sourceId: source.id,
                etag: read.etag,
                lastModified: read.lastModified,
                readAt: now(),
                nextRefreshAt: now() + limits.defaultRefreshIntervalMs,
                readFrom: read.readFrom,
            })
            return 'unchanged'
        }
        const documents = await enforceProjectCeilings(source, read.documents ?? [])
        await options.store.replaceDocuments({
            projectId: source.projectId,
            sourceId: source.id,
            documents,
            etag: read.etag,
            lastModified: read.lastModified,
            readAt: now(),
            nextRefreshAt: now() + limits.defaultRefreshIntervalMs,
            ...outcome(
                read.partial === true,
                documents.length < (read.documents?.length ?? 0),
                read.partialReason
            ),
            readFrom: read.readFrom,
        })
        return 'updated'
    }

    async function pollOnce(): Promise<SourceRefreshReport> {
        const at = now()
        // One service failing to maintain its connections must never stop the
        // others, nor the claiming of sources below.
        for (const maintain of [
            options.github?.maintain,
            options.notion?.maintain,
            options.drive?.maintain,
        ]) {
            try {
                await maintain?.()
            } catch (error) {
                options.onError?.(error, {})
            }
        }
        await options.store.eraseRemoved(at - sourceRemovalGraceMs)
        const claimed = await options.store.claimDue(at, batchSize, limits.readingLeaseMs)
        let updated = 0
        let unchanged = 0
        let failed = 0
        for (const source of claimed) {
            if (stopped) break
            try {
                const outcome = await refreshSource(source)
                if (outcome === 'unchanged') unchanged += 1
                else updated += 1
                const current = await options.store.get(source.projectId, source.id)
                if (current !== null) options.onSourceFinished?.(current)
            } catch (error) {
                if (stopped) break
                failed += 1
                if (error instanceof ServiceError && error.code === 'reconnect') {
                    await options.store.recordFailure({
                        sourceId: source.id,
                        reason: `Reconnect ${projectServiceNames[serviceOfSource(source)]}.`,
                        problem: 'refused',
                        at: now(),
                        nextRefreshAt: null,
                        failures: source.consecutiveFailures + 1,
                    })
                    continue
                }
                const failures = source.consecutiveFailures + 1
                const reason = plainFailureReason(error, limits.maxFailureReasonLength)
                options.onError?.(error, { sourceId: source.id })
                try {
                    await options.store.recordFailure({
                        sourceId: source.id,
                        reason,
                        problem: problemOf(source, error),
                        at: now(),
                        nextRefreshAt: source.kind === 'file' ? null : now() + backoffMs(failures),
                        failures,
                    })
                    const current = await options.store.get(source.projectId, source.id)
                    if (current !== null) options.onSourceFinished?.(current)
                } catch (recordError) {
                    options.onError?.(recordError, { sourceId: source.id })
                }
            }
        }
        return { ranAt: at, claimed: claimed.length, updated, unchanged, failed }
    }

    function nudge() {
        if (stopped || running !== undefined) return
        running = pollOnce().finally(() => {
            running = undefined
        })
        running.catch(error => options.onError?.(error, {}))
    }

    return {
        pollOnce,
        nudge,
        async start() {
            if (timer !== undefined) return
            stopped = false
            activeAbort = new AbortController()
            await options.store.recoverReadingOnStartup(now())
            timer = setInterval(nudge, pollIntervalMs)
            nudge()
        },
        async stop() {
            stopped = true
            if (timer !== undefined) clearInterval(timer)
            timer = undefined
            activeAbort?.abort()
            activeAbort = undefined
            await running?.catch(() => undefined)
        },
    }
}

export type SourceRuntime = ReturnType<typeof createSourceRuntime>
