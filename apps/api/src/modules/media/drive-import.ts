// cspell:words ftyp
import {
    MediaSourceCapacityError,
    type DriveImportFileRecord,
    type DriveImportRecord,
    type MediaAssetStore,
} from '@postdot/db'

import type { DriveMediaGrant } from '../sources/google-drive'
import { ServiceError } from '../sources/service'

export type DriveMediaProblem =
    | 'unsupported'
    | 'too_large'
    | 'gone'
    | 'access'
    | 'quota'
    | 'unavailable'

export type DriveMediaFile = DriveImportFileRecord

export interface DriveMediaJob {
    readonly id: string
    readonly projectId: string
    readonly userId: string
    readonly status: DriveImportRecord['state']
    readonly expiresAt: number
    readonly files: DriveMediaFile[]
}

/** The shared job table (migration 0128). The Drive grant is never stored here. */
export interface DriveMediaImportStorePort {
    create(input: {
        readonly id: string
        readonly projectId: string
        readonly userId: string
        readonly expiresAt: number
    }): Promise<void>
    read(id: string): Promise<DriveImportRecord | null>
    claim(id: string, owner: string, files: readonly DriveMediaFile[], at: number): Promise<boolean>
    update(id: string, owner: string, files: readonly DriveMediaFile[], at: number): Promise<void>
    touch(id: string, owner: string, at: number): Promise<void>
    complete(id: string, owner: string, files: readonly DriveMediaFile[], at: number): Promise<void>
    failStale(id: string, staleBefore: number, at: number): Promise<boolean>
    dropWaiting(id: string, userId: string): Promise<void>
    prune(at: number, retainedMs: number): Promise<void>
}

export interface DriveMediaPort {
    startMedia(
        project: string,
        user: string,
        session: string | null,
        importId: string,
        contentTypes: readonly string[]
    ): Promise<{ readonly authorizationUrl: string; readonly expiresAt: number }>
    finishMedia(
        url: URL,
        user: string,
        session: string,
        allowed: (project: string) => Promise<boolean>
    ): Promise<{
        readonly project: string
        readonly importId: string
        readonly picked: readonly string[]
        readonly grant: DriveMediaGrant
    }>
    mediaMetadata(
        grant: DriveMediaGrant,
        id: string
    ): Promise<{ readonly title: string; readonly mime: string; readonly size: number | null }>
    mediaOpen(
        grant: DriveMediaGrant,
        id: string,
        signal: AbortSignal
    ): Promise<ReadableStream<Uint8Array>>
    importId(url: URL): Promise<string | null>
}

export interface DriveMediaQuota {
    exceedsWorkspaceQuota(projectId: string, additionalBytes: number): Promise<boolean>
    withWorkspaceQuota?<T>(projectId: string, run: () => Promise<T>): Promise<T>
}

export class DriveMediaImportError extends Error {
    readonly code: 'not_configured' | 'unavailable' | 'not_found'
    readonly status: 404 | 409 | 503

    constructor(code: DriveMediaImportError['code'], status: 404 | 409 | 503, message: string) {
        super(message)
        this.name = 'DriveMediaImportError'
        this.code = code
        this.status = status
    }
}

export interface DriveMediaImporter {
    start(input: {
        readonly projectId: string
        readonly userId: string
        readonly sessionId: string | null
    }): Promise<{
        readonly importId: string
        readonly authorizationUrl: string
        readonly expiresAt: number
    }>
    importId(url: URL): Promise<string | null>
    finish(
        url: URL,
        userId: string,
        sessionId: string,
        allowed: (project: string) => Promise<boolean>
    ): Promise<{ readonly importId: string }>
    get(projectId: string, importId: string, userId: string): Promise<DriveMediaJob | null>
    peek(importId: string): Promise<{ readonly projectId: string; readonly userId: string } | null>
}

const idleTimeoutMs = 60_000
const prefixTarget = 12
const retainedJobMs = 3_600_000
const staleCopyMs = 120_000
const heartbeatMsDefault = 10_000

interface ChunkReader {
    read(): Promise<{ readonly done: boolean; readonly value: Uint8Array }>
    cancel(): Promise<void>
}

class CopyFailure extends Error {
    constructor(readonly problem: DriveMediaProblem) {
        super(problem)
    }
}

function problemOf(error: unknown): DriveMediaProblem {
    if (error instanceof CopyFailure) return error.problem
    if (error instanceof MediaSourceCapacityError) return 'quota'
    if (error instanceof ServiceError) {
        if (error.code === 'not_found') return 'gone'
        if (
            error.code === 'access_denied' ||
            error.code === 'invalid_token' ||
            error.code === 'reconnect'
        )
            return 'access'
        if (error.code === 'unsupported') return 'unsupported'
        if (error.code === 'too_large') return 'too_large'
    }
    return 'unavailable'
}

/** The file type the bytes themselves say, never the name or type Google claims. */
function sniffContentType(bytes: Uint8Array): string | null {
    if (
        bytes.byteLength >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47
    )
        return 'image/png'
    if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
    if (
        bytes.byteLength >= 12 &&
        String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
        String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
    )
        return 'image/webp'
    if (bytes.byteLength >= 8 && String.fromCharCode(...bytes.subarray(4, 8)) === 'ftyp')
        return 'video/mp4'
    return null
}

function extensionFor(contentType: string): string {
    switch (contentType) {
        case 'image/jpeg':
            return 'jpg'
        case 'image/webp':
            return 'webp'
        case 'video/mp4':
            return 'mp4'
        default:
            return 'png'
    }
}

function unsafeNameCharacter(character: string): boolean {
    const code = character.codePointAt(0) ?? 0
    return (
        code < 32 ||
        code === 127 ||
        code === 0x061c ||
        code === 0x200e ||
        code === 0x200f ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069) ||
        code === 0xfeff
    )
}

function filenameFor(title: string, contentType: string): string {
    const cleaned = [...title.replaceAll(/[\\/]/g, '_')]
        .map(character => (unsafeNameCharacter(character) ? '_' : character))
        .slice(0, 255)
        .join('')
        .trim()
    const name = cleaned === '' || cleaned === '.' || cleaned === '..' ? 'Google Drive' : cleaned
    return /\.[A-Za-z0-9]{1,8}$/.test(name) ? name : `${name}.${extensionFor(contentType)}`
}

function viewOf(record: DriveImportRecord): DriveMediaJob {
    return {
        id: record.id,
        projectId: record.projectId,
        userId: record.userId,
        status: record.state,
        expiresAt: record.expiresAt,
        files: record.files,
    }
}

interface CopyContext {
    readonly projectId: string
    readonly userId: string
    readonly grant: DriveMediaGrant
}

export function createDriveMediaImporter(options: {
    readonly media: Pick<
        MediaAssetStore,
        | 'getUploadPolicy'
        | 'reserveUpload'
        | 'upload'
        | 'finalizeUpload'
        | 'requestDeletion'
        | 'permanentlyDeleteAsset'
    >
    readonly drive: DriveMediaPort
    readonly store: DriveMediaImportStorePort
    readonly quota?: DriveMediaQuota
    readonly now?: () => number
    readonly idleTimeoutMs?: number
    readonly heartbeatMs?: number
}): DriveMediaImporter {
    const now = options.now ?? Date.now
    const idleMs = options.idleTimeoutMs ?? idleTimeoutMs
    const heartbeatMs = options.heartbeatMs ?? heartbeatMsDefault
    const owner = crypto.randomUUID()
    const store = options.store

    async function removeQuietly(context: CopyContext, assetId: string) {
        try {
            await options.media.requestDeletion(context.projectId, assetId, context.userId)
            await options.media.permanentlyDeleteAsset(context.projectId, assetId, context.userId)
        } catch {
            // The asset stays failed and out of the library: removal is tidiness, not the copy.
        }
    }

    async function copyFile(context: CopyContext, file: DriveMediaFile): Promise<void> {
        const policy = await options.media.getUploadPolicy(context.projectId, context.userId)
        if (policy === null) throw new CopyFailure('unavailable')
        const meta = await options.drive.mediaMetadata(context.grant, file.id)
        file.title = meta.title
        if (!policy.allowedContentTypes.includes(meta.mime)) throw new CopyFailure('unsupported')
        if (meta.size !== null && meta.size > policy.maxFileSize) throw new CopyFailure('too_large')
        if (
            options.quota !== undefined &&
            (await options.quota.exceedsWorkspaceQuota(context.projectId, meta.size ?? 0))
        )
            throw new CopyFailure('quota')

        const abort = new AbortController()
        let timer: ReturnType<typeof setTimeout> | undefined
        const resetIdle = () => {
            if (timer !== undefined) clearTimeout(timer)
            timer = setTimeout(() => abort.abort(), idleMs)
        }
        let reader: ChunkReader | undefined
        try {
            // The idle clock runs before the download opens: a Google answer
            // that never arrives fails this file instead of holding the copy.
            resetIdle()
            const body = await options.drive.mediaOpen(context.grant, file.id, abort.signal)
            reader = body.getReader() as unknown as ChunkReader
            const read = async () => {
                const next = await reader!.read()
                if (!next.done) resetIdle()
                return next
            }
            // Only the bytes the sniff needs are held back; the rest of a
            // large first chunk rides along as carry-over instead of being
            // copied into a second full buffer.
            const headParts: Uint8Array[] = []
            let headLength = 0
            let carry: Uint8Array | null = null
            while (headLength < prefixTarget) {
                const next = await read()
                if (next.done) break
                const needed = prefixTarget - headLength
                if (next.value.byteLength > needed) {
                    headParts.push(next.value.subarray(0, needed))
                    carry = next.value.subarray(needed)
                    headLength += needed
                } else {
                    headParts.push(next.value)
                    headLength += next.value.byteLength
                }
            }
            const prefix = new Uint8Array(headLength)
            let offset = 0
            for (const part of headParts) {
                prefix.set(part, offset)
                offset += part.byteLength
            }
            const contentType = sniffContentType(prefix)
            if (contentType === null || !policy.allowedContentTypes.includes(contentType))
                throw new CopyFailure('unsupported')
            if (prefix.byteLength + (carry?.byteLength ?? 0) > policy.maxFileSize)
                throw new CopyFailure('too_large')
            const quota = options.quota
            const copyReserved = async () => {
                const reservation = await options.media.reserveUpload({
                    projectId: context.projectId,
                    subjectId: context.userId,
                    originalFilename: filenameFor(meta.title, contentType),
                    ...(meta.size === null ? {} : { expectedSize: meta.size }),
                    contentType,
                })
                if (reservation === null) throw new CopyFailure('quota')
                let counted = prefix.byteLength + (carry?.byteLength ?? 0)
                let started = false
                const source = new ReadableStream<Uint8Array>({
                    async pull(controller) {
                        try {
                            if (!started) {
                                started = true
                                if (prefix.byteLength > 0) controller.enqueue(prefix)
                                if (carry !== null) controller.enqueue(carry)
                                return
                            }
                            const next = await read()
                            if (next.done) {
                                controller.close()
                                return
                            }
                            counted += next.value.byteLength
                            if (counted > policy.maxFileSize) {
                                controller.error(new CopyFailure('too_large'))
                                return
                            }
                            controller.enqueue(next.value)
                        } catch (error) {
                            controller.error(error)
                        }
                    },
                    cancel() {
                        abort.abort()
                    },
                })
                const uploaded = await options.media.upload({
                    projectId: context.projectId,
                    subjectId: context.userId,
                    intentId: reservation.intent.id,
                    source,
                })
                if (uploaded.kind !== 'uploaded' && uploaded.kind !== 'already_complete')
                    throw new CopyFailure('unavailable')
                const finalized = await options.media.finalizeUpload({
                    projectId: context.projectId,
                    subjectId: context.userId,
                    intentId: reservation.intent.id,
                })
                if (finalized.kind === 'not_found') throw new CopyFailure('unavailable')
                if (finalized.kind === 'failed' || finalized.kind === 'pending') {
                    await removeQuietly(context, finalized.reservation.asset.id)
                    throw new CopyFailure(
                        finalized.kind === 'failed' ? 'unsupported' : 'unavailable'
                    )
                }
                const assetId = finalized.reservation.asset.id
                if (
                    quota !== undefined &&
                    (await quota.exceedsWorkspaceQuota(context.projectId, 0))
                ) {
                    await removeQuietly(context, assetId)
                    throw new CopyFailure('quota')
                }
                return assetId
            }
            file.assetId =
                quota?.withWorkspaceQuota !== undefined
                    ? await quota.withWorkspaceQuota(context.projectId, copyReserved)
                    : await copyReserved()
            file.status = 'ready'
        } finally {
            if (timer !== undefined) clearTimeout(timer)
            if (file.status === 'copying' && reader !== undefined && !abort.signal.aborted) {
                abort.abort()
                await reader.cancel().catch(() => undefined)
            }
        }
    }

    function abortReason(error: unknown): boolean {
        return error instanceof Error && error.name === 'AbortError'
    }

    async function run(
        context: CopyContext & { readonly importId: string },
        files: DriveMediaFile[]
    ) {
        const snapshot = () => files.map(file => ({ ...file }))
        const persist = async () => {
            try {
                await store.update(context.importId, owner, snapshot(), now())
            } catch {
                // A lost progress write heals through the heartbeat: the poll
                // settles a silent job as unavailable instead of copying twice.
            }
        }
        const heartbeat = setInterval(() => {
            void store.touch(context.importId, owner, now()).catch(() => undefined)
        }, heartbeatMs)
        ;(heartbeat as { unref?: () => void }).unref?.()
        try {
            let next = 0
            const worker = async () => {
                for (;;) {
                    const index = next
                    next += 1
                    if (index >= files.length) return
                    const file = files[index]!
                    file.status = 'copying'
                    try {
                        await copyFile(context, file)
                    } catch (error) {
                        file.status = 'failed'
                        file.problem = abortReason(error) ? 'unavailable' : problemOf(error)
                    }
                    await persist()
                }
            }
            await Promise.all([worker(), worker()])
        } finally {
            clearInterval(heartbeat)
        }
        try {
            await store.complete(context.importId, owner, snapshot(), now())
        } catch {
            // The copies landed; a lost finish write is settled by the stale check.
        }
    }

    function notFound(): DriveMediaImportError {
        return new DriveMediaImportError('not_found', 404, 'This import is no longer available')
    }

    return {
        async start(input) {
            await store.prune(now(), retainedJobMs).catch(() => undefined)
            const policy = await options.media.getUploadPolicy(input.projectId, input.userId)
            if (policy === null) throw notFound()
            const importId = crypto.randomUUID()
            let started: { readonly authorizationUrl: string; readonly expiresAt: number }
            try {
                started = await options.drive.startMedia(
                    input.projectId,
                    input.userId,
                    input.sessionId,
                    importId,
                    policy.allowedContentTypes
                )
            } catch (error) {
                if (error instanceof ServiceError && error.code === 'not_configured')
                    throw new DriveMediaImportError(
                        'not_configured',
                        409,
                        'The Google application is not set up on this installation'
                    )
                throw new DriveMediaImportError('unavailable', 503, 'Google Drive is unavailable')
            }
            try {
                await store.create({
                    id: importId,
                    projectId: input.projectId,
                    userId: input.userId,
                    expiresAt: started.expiresAt,
                })
            } catch {
                throw new DriveMediaImportError('unavailable', 503, 'Google Drive is unavailable')
            }
            return { importId, ...started }
        },
        importId(url) {
            return options.drive.importId(url)
        },
        async finish(url, userId, sessionId, allowed) {
            // Peeked before the flow is consumed: a refusal from Google (or an
            // expired flow) settles the waiting job at once instead of leaving
            // the other tab watching a copy that will never start. A forbidden
            // return (wrong person or session) drops nothing.
            const importId = await options.drive.importId(url).catch(() => null)
            let finished: Awaited<ReturnType<DriveMediaPort['finishMedia']>>
            try {
                finished = await options.drive.finishMedia(url, userId, sessionId, allowed)
            } catch (error) {
                if (
                    importId !== null &&
                    error instanceof ServiceError &&
                    (error.code === 'refused' || error.code === 'expired')
                )
                    await store.dropWaiting(importId, userId).catch(() => undefined)
                throw error
            }
            const record = await store.read(finished.importId)
            if (
                record === null ||
                record.projectId !== finished.project ||
                record.userId !== userId ||
                record.state !== 'waiting'
            )
                throw notFound()
            const files: DriveMediaFile[] = finished.picked.map(id => ({
                id,
                title: null,
                status: 'waiting',
                problem: null,
                assetId: null,
            }))
            if (!(await store.claim(finished.importId, owner, files, now()))) throw notFound()
            // The grant lives only in this process's memory from here to the
            // end of the copies; the shared table never sees it.
            void run(
                {
                    importId: finished.importId,
                    projectId: finished.project,
                    userId,
                    grant: finished.grant,
                },
                files
            )
            return { importId: finished.importId }
        },
        async get(projectId, importId, userId) {
            await store.prune(now(), retainedJobMs).catch(() => undefined)
            let record = await store.read(importId)
            if (record === null || record.projectId !== projectId || record.userId !== userId)
                return null
            if (record.state === 'waiting' && record.expiresAt <= now()) {
                await store.dropWaiting(importId, userId).catch(() => undefined)
                return null
            }
            if (
                record.state === 'copying' &&
                (record.heartbeatAt === null || record.heartbeatAt <= now() - staleCopyMs)
            ) {
                // The copying server stopped: settle what never landed so the
                // person is told to try again, on whichever server they poll.
                await store.failStale(importId, now() - staleCopyMs, now()).catch(() => false)
                record = await store.read(importId)
                if (record === null || record.projectId !== projectId || record.userId !== userId)
                    return null
            }
            return viewOf(record)
        },
        async peek(importId) {
            const record = await store.read(importId)
            return record === null ? null : { projectId: record.projectId, userId: record.userId }
        },
    }
}
