// cspell:words ftyp
import {
    MediaSourceCapacityError,
    type MediaAssetStore,
    type MediaUploadReservation,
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

export interface DriveMediaFile {
    readonly id: string
    title: string | null
    status: 'waiting' | 'copying' | 'ready' | 'failed'
    problem: DriveMediaProblem | null
    reservation: MediaUploadReservation | null
}

export interface DriveMediaJob {
    readonly id: string
    readonly projectId: string
    readonly userId: string
    status: 'waiting' | 'copying' | 'done'
    readonly expiresAt: number
    finishedAt: number | null
    files: DriveMediaFile[]
    grant: DriveMediaGrant | null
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
    get(projectId: string, importId: string, userId: string): DriveMediaJob | null
    peek(importId: string): { readonly projectId: string; readonly userId: string } | null
}

const idleTimeoutMs = 60_000
const prefixTarget = 12
const retainedJobMs = 3_600_000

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

function filenameFor(title: string, contentType: string): string {
    const cleaned = Array.from(title.replaceAll(/[\\/]/g, '_'), character => {
        const code = character.codePointAt(0) ?? 0
        return code < 32 || code === 127 ? '_' : character
    })
        .join('')
        .trim()
        .slice(0, 255)
    const name = cleaned === '' || cleaned === '.' || cleaned === '..' ? 'Google Drive' : cleaned
    return /\.[A-Za-z0-9]{1,8}$/.test(name) ? name : `${name}.${extensionFor(contentType)}`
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
    readonly quota?: DriveMediaQuota
    readonly now?: () => number
    readonly idleTimeoutMs?: number
}): DriveMediaImporter {
    const now = options.now ?? Date.now
    const idleMs = options.idleTimeoutMs ?? idleTimeoutMs
    const jobs = new Map<string, DriveMediaJob>()

    function prune() {
        const at = now()
        for (const [id, job] of jobs) {
            if (job.status === 'waiting' && job.expiresAt <= at) jobs.delete(id)
            else if (
                job.status === 'done' &&
                job.finishedAt !== null &&
                job.finishedAt + retainedJobMs < at
            )
                jobs.delete(id)
        }
    }

    async function copyFile(job: DriveMediaJob, file: DriveMediaFile): Promise<void> {
        const grant = job.grant
        if (grant === null) throw new CopyFailure('access')
        const policy = await options.media.getUploadPolicy(job.projectId, job.userId)
        if (policy === null) throw new CopyFailure('unavailable')
        const meta = await options.drive.mediaMetadata(grant, file.id)
        file.title = meta.title
        if (!policy.allowedContentTypes.includes(meta.mime)) throw new CopyFailure('unsupported')
        if (meta.size !== null && meta.size > policy.maxFileSize) throw new CopyFailure('too_large')
        if (
            options.quota !== undefined &&
            (await options.quota.exceedsWorkspaceQuota(job.projectId, meta.size ?? 0))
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
            const body = await options.drive.mediaOpen(grant, file.id, abort.signal)
            reader = body.getReader() as unknown as ChunkReader
            resetIdle()
            const read = async () => {
                const next = await reader!.read()
                if (!next.done) resetIdle()
                return next
            }
            const parts: Uint8Array[] = []
            let prefixLength = 0
            while (prefixLength < prefixTarget) {
                const next = await read()
                if (next.done) break
                parts.push(next.value)
                prefixLength += next.value.byteLength
            }
            const prefix = new Uint8Array(prefixLength)
            let offset = 0
            for (const part of parts) {
                prefix.set(part, offset)
                offset += part.byteLength
            }
            const contentType = sniffContentType(prefix)
            if (contentType === null || !policy.allowedContentTypes.includes(contentType))
                throw new CopyFailure('unsupported')
            const quota = options.quota
            const copyReserved = async () => {
                const reservation = await options.media.reserveUpload({
                    projectId: job.projectId,
                    subjectId: job.userId,
                    originalFilename: filenameFor(meta.title, contentType),
                    ...(meta.size === null ? {} : { expectedSize: meta.size }),
                    contentType,
                })
                if (reservation === null) throw new CopyFailure('quota')
                let counted = prefix.byteLength
                let started = false
                const source = new ReadableStream<Uint8Array>({
                    async pull(controller) {
                        try {
                            if (!started) {
                                started = true
                                if (prefix.byteLength > 0) controller.enqueue(prefix)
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
                    projectId: job.projectId,
                    subjectId: job.userId,
                    intentId: reservation.intent.id,
                    source,
                })
                if (uploaded.kind !== 'uploaded' && uploaded.kind !== 'already_complete')
                    throw new CopyFailure('unavailable')
                const finalized = await options.media.finalizeUpload({
                    projectId: job.projectId,
                    subjectId: job.userId,
                    intentId: reservation.intent.id,
                })
                if (finalized.kind === 'not_found') throw new CopyFailure('unavailable')
                if (finalized.kind === 'failed' || finalized.kind === 'pending') {
                    await removeQuietly(job, finalized.reservation.asset.id)
                    throw new CopyFailure(
                        finalized.kind === 'failed' ? 'unsupported' : 'unavailable'
                    )
                }
                if (quota !== undefined && (await quota.exceedsWorkspaceQuota(job.projectId, 0))) {
                    await removeQuietly(job, finalized.reservation.asset.id)
                    throw new CopyFailure('quota')
                }
                return finalized.reservation
            }
            file.reservation =
                quota?.withWorkspaceQuota !== undefined
                    ? await quota.withWorkspaceQuota(job.projectId, copyReserved)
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

    async function removeQuietly(job: DriveMediaJob, assetId: string) {
        try {
            await options.media.requestDeletion(job.projectId, assetId, job.userId)
            await options.media.permanentlyDeleteAsset(job.projectId, assetId, job.userId)
        } catch {
            // The asset stays failed and out of the library: removal is tidiness, not the copy.
        }
    }

    async function run(job: DriveMediaJob) {
        let next = 0
        const worker = async () => {
            for (;;) {
                const index = next
                next += 1
                if (index >= job.files.length) return
                const file = job.files[index]!
                file.status = 'copying'
                try {
                    await copyFile(job, file)
                } catch (error) {
                    if (abortReason(error)) {
                        file.status = 'failed'
                        file.problem = 'unavailable'
                    } else {
                        file.status = 'failed'
                        file.problem = problemOf(error)
                    }
                }
            }
        }
        await Promise.all([worker(), worker()])
        job.status = 'done'
        job.finishedAt = now()
        job.grant = null
    }

    function abortReason(error: unknown): boolean {
        return error instanceof Error && error.name === 'AbortError'
    }

    return {
        async start(input) {
            prune()
            const policy = await options.media.getUploadPolicy(input.projectId, input.userId)
            if (policy === null)
                throw new DriveMediaImportError('not_found', 404, 'Project not found')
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
            jobs.set(importId, {
                id: importId,
                projectId: input.projectId,
                userId: input.userId,
                status: 'waiting',
                expiresAt: started.expiresAt,
                finishedAt: null,
                files: [],
                grant: null,
            })
            return { importId, ...started }
        },
        importId(url) {
            return options.drive.importId(url)
        },
        async finish(url, userId, sessionId, allowed) {
            const finished = await options.drive.finishMedia(url, userId, sessionId, allowed)
            prune()
            const job = jobs.get(finished.importId)
            if (job === undefined || job.projectId !== finished.project || job.userId !== userId)
                throw new DriveMediaImportError(
                    'not_found',
                    404,
                    'This import is no longer available'
                )
            job.grant = finished.grant
            job.files = finished.picked.map(id => ({
                id,
                title: null,
                status: 'waiting' as const,
                problem: null,
                reservation: null,
            }))
            job.status = 'copying'
            void run(job)
            return { importId: finished.importId }
        },
        get(projectId, importId, userId) {
            prune()
            const job = jobs.get(importId)
            if (job === undefined || job.projectId !== projectId || job.userId !== userId)
                return null
            return job
        },
        peek(importId) {
            const job = jobs.get(importId)
            return job === undefined ? null : { projectId: job.projectId, userId: job.userId }
        },
    }
}
