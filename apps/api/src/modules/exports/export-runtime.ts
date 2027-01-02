import type { DatabaseHandle, ProjectArchiveStore } from '@postdot/db'
import type { MediaStore } from '@postdot/media'

import { writeProjectArchive } from './project-archive'

/**
 * The export job. A request row is claimed under a lease, written into the
 * media store as a zip, and marked ready; the person downloads it through a
 * token that expires.
 *
 * The archive is streamed straight into the store: the builder writes a chunk,
 * the stream hands it on, and the database page is released before the next one
 * is read. Nothing holds the archive in memory, and a slow backend applies
 * backpressure through the stream instead of a growing buffer.
 *
 * Each attempt writes one unique object key named by its claim token. A build
 * that runs longer than the lease window renews the lease by heartbeat, so it
 * is never reclaimed from under itself; a build whose heartbeat stops (the
 * leader died, or stalled past its lease) can be taken over, and the fenced
 * completion in the store keeps the superseded attempt from overwriting the
 * archive its replacement wrote. Failed, abandoned and expired objects stay
 * queued in the cleanup table until deleted, retried on later passes.
 */

export const projectExportDefaults = {
    intervalMs: 30 * 1000,
    batchSize: 2,
    cleanupBatchSize: 20,
    /** How long a download link stays valid after the archive is ready. */
    linkTtlMs: 7 * 24 * 60 * 60 * 1000,
    /** How long a claim lasts without a heartbeat before it can be taken over. */
    leaseMs: 30 * 60 * 1000,
    /** A claimed row whose lease lapsed this long ago was abandoned. Kept equal to the lease window. */
    staleAfterMs: 30 * 60 * 1000,
    /** How often a running build renews its lease. */
    heartbeatMs: 10 * 60 * 1000,
} as const

export interface ProjectExportRuntimeOptions {
    readonly database: DatabaseHandle
    readonly store: ProjectArchiveStore
    readonly media: MediaStore
    readonly now?: () => number
    readonly newId?: () => string
    readonly intervalMs?: number
    readonly batchSize?: number
    readonly cleanupBatchSize?: number
    readonly leaseMs?: number
    readonly heartbeatMs?: number
    readonly linkTtlMs?: number
    readonly generator?: string
    readonly onError?: (error: unknown, context: { readonly exportId?: string }) => void
}

/** A ReadableStream fed by a producer that waits when the consumer is behind. */
function streamFromProducer(
    produce: (write: (chunk: Uint8Array) => Promise<void>) => Promise<void>
): ReadableStream<Uint8Array> {
    let resume: (() => void) | undefined
    let cancelled = false
    return new ReadableStream<Uint8Array>({
        start(controller) {
            void (async () => {
                try {
                    await produce(async chunk => {
                        if (cancelled) throw new Error('Archive upload was cancelled')
                        controller.enqueue(chunk)
                        if ((controller.desiredSize ?? 0) > 0) return
                        await new Promise<void>(resolve => {
                            resume = resolve
                        })
                        if (cancelled) throw new Error('Archive upload was cancelled')
                    })
                    if (!cancelled) controller.close()
                } catch (error) {
                    if (!cancelled) controller.error(error)
                }
            })()
        },
        pull() {
            const next = resume
            resume = undefined
            next?.()
        },
        cancel() {
            cancelled = true
            const next = resume
            resume = undefined
            next?.()
        },
    })
}

export function createProjectExportRuntime(options: ProjectExportRuntimeOptions) {
    const now = options.now ?? Date.now
    const newId = options.newId ?? (() => crypto.randomUUID())
    const intervalMs = options.intervalMs ?? projectExportDefaults.intervalMs
    const batchSize = options.batchSize ?? projectExportDefaults.batchSize
    const cleanupBatchSize = options.cleanupBatchSize ?? projectExportDefaults.cleanupBatchSize
    const leaseMs = options.leaseMs ?? projectExportDefaults.leaseMs
    const heartbeatMs = options.heartbeatMs ?? projectExportDefaults.heartbeatMs
    const linkTtlMs = options.linkTtlMs ?? projectExportDefaults.linkTtlMs
    const generator = options.generator ?? 'postdot'
    let timer: ReturnType<typeof setInterval> | undefined
    let running: Promise<void> | undefined

    async function mediaObjects(projectId: string) {
        const rows = await options.database.sql
            .statement<{
                readonly assetId: string
                readonly fileName: string | null
                readonly objectKey: string
                readonly byteSize: number
            }>(
                `select a."id" as "assetId", a."original_filename" as "fileName",
                    r."object_key" as "objectKey", r."byte_size" as "byteSize"
                from "media_assets" a
                join "media_representations" r on r."project_id" = a."project_id" and r."asset_id" = a."id"
                where a."project_id" = ?1 and r."kind" = 'original' and r."state" = 'ready'
                order by a."id"`
            )
            .all(projectId)
        return rows.map(row => ({
            assetId: row.assetId,
            fileName: row.fileName ?? 'file',
            objectKey: row.objectKey,
            byteSize: Number(row.byteSize),
        }))
    }

    /**
     * Deletes one attempt object the caller already knows is unwinnable (its
     * build failed, or its completion lost the lease). The cleanup record is
     * dropped only after the delete lands; on failure it stays queued and the
     * next sweep retries it.
     */
    async function discardAttempt(attemptKey: string, exportId: string): Promise<void> {
        try {
            await options.media.delete(attemptKey)
        } catch (error) {
            options.onError?.(error, { exportId })
            return
        }
        await options.store.completeCleanup({ objectKey: attemptKey, at: now() })
    }

    async function build(
        projectId: string,
        exportId: string,
        claimToken: string,
        attemptKey: string
    ): Promise<void> {
        const objects = await mediaObjects(projectId)
        // Renew the lease while the build runs, so a long archive is never
        // mistaken for an abandoned one. A heartbeat error is reported and the
        // build carries on: if renewals keep failing the lease lapses, another
        // attempt takes over, and the fenced completion below loses safely.
        let renewal: Promise<boolean | void> | undefined
        const heartbeat = setInterval(() => {
            if (renewal) return
            const at = now()
            renewal = options.store
                .heartbeat({
                    id: exportId,
                    claimToken,
                    at,
                    leaseExpiresAt: at + leaseMs,
                })
                .catch(error => options.onError?.(error, { exportId }))
                .finally(() => {
                    renewal = undefined
                })
        }, heartbeatMs)
        let stored
        try {
            // `put` resolves with the stored metadata once the stream ends, so the
            // stream's own failure is what the caller sees.
            const source = streamFromProducer(async write => {
                await writeProjectArchive({
                    projectId,
                    store: options.store,
                    media: options.media,
                    mediaObjects: objects,
                    write,
                    now,
                    generator,
                })
            })
            stored = await options.media
                .put(attemptKey, source, { contentType: 'application/zip' })
                .catch(async error => {
                    // A storage error can occur before the adapter starts
                    // reading. Release the producer in that case as well.
                    if (!source.locked) await source.cancel().catch(() => {})
                    throw error
                })
        } finally {
            // A concurrent renewal can abort the PostgreSQL transaction that
            // marks this attempt ready or failed. Drain it before either write.
            clearInterval(heartbeat)
            await renewal
        }
        const completedAt = now()
        const ready = await options.store.markReady({
            id: exportId,
            claimToken,
            mediaKey: attemptKey,
            bytes: stored.size,
            at: completedAt,
            // The download window starts when the archive is ready, not
            // when it was requested: queueing and build time are free.
            expiresAt: completedAt + linkTtlMs,
        })
        if (!ready) {
            // Superseded while writing. The winning archive keeps its own
            // unique key; this attempt's object is deleted, never promoted.
            await discardAttempt(attemptKey, exportId)
        }
    }

    /**
     * Deletes queued objects: partials from failed or abandoned attempts and
     * archives whose download window has closed. A failed deletion counts an
     * attempt and stays queued for the next pass, so storage errors retry
     * instead of leaking objects.
     */
    async function sweepCleanups(): Promise<void> {
        const at = now()
        await options.store.enqueueExpiredCleanups({ at, limit: cleanupBatchSize })
        const pending = await options.store.pendingCleanups({ at, limit: cleanupBatchSize })
        for (const record of pending) {
            try {
                await options.media.delete(record.objectKey)
            } catch (error) {
                options.onError?.(error, { exportId: record.exportId })
                await options.store.failCleanup({ objectKey: record.objectKey, at: now() })
                continue
            }
            await options.store.completeCleanup({ objectKey: record.objectKey, at: now() })
        }
    }

    async function tick(): Promise<void> {
        await sweepCleanups()
        const claimed = await options.store.claimable(batchSize, now())
        for (const request of claimed) {
            const claimToken = newId()
            const attemptKey = `exports/${request.projectId}/${request.id}/${claimToken.replace(/[^A-Za-z0-9._-]/g, '-')}.zip`
            const at = now()
            const started = await options.store.claim({
                id: request.id,
                claimToken,
                attemptKey,
                at,
                leaseExpiresAt: at + leaseMs,
            })
            if (!started) continue
            try {
                await build(request.projectId, request.id, claimToken, attemptKey)
            } catch (error) {
                options.onError?.(error, { exportId: request.id })
                await options.store.markFailed({
                    id: request.id,
                    claimToken,
                    error: error instanceof Error ? error.message : String(error),
                    at: now(),
                })
                // The partial object at this attempt's unique key is never
                // promoted. Delete it now; if that fails its cleanup record
                // stays queued for the next sweep.
                await discardAttempt(attemptKey, request.id)
            }
        }
    }

    return {
        tick,
        async start() {
            if (timer !== undefined) return
            const run = () => {
                if (running !== undefined) return
                running = tick()
                    .catch(error => options.onError?.(error, {}))
                    .finally(() => {
                        running = undefined
                    })
            }
            timer = setInterval(run, intervalMs)
            run()
        },
        async stop() {
            if (timer !== undefined) clearInterval(timer)
            timer = undefined
            await running?.catch(() => undefined)
        },
    }
}

export type ProjectExportRuntime = ReturnType<typeof createProjectExportRuntime>
