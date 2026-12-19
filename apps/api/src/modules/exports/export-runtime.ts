import type { DatabaseHandle, ProjectArchiveStore } from '@postdot/db'
import type { MediaStore } from '@postdot/media'

import { writeProjectArchive } from './project-archive'

/**
 * The export job. A request row is claimed, written into the media store as a
 * zip, and marked ready; the person downloads it through a token that expires.
 *
 * The archive is streamed straight into the store: the builder writes a chunk,
 * the stream hands it on, and the database page is released before the next one
 * is read. Nothing holds the archive in memory, and a slow backend applies
 * backpressure through the stream instead of a growing buffer.
 */

export const projectExportDefaults = {
    intervalMs: 30 * 1000,
    batchSize: 2,
    /** How long a download link stays valid after the archive is ready. */
    linkTtlMs: 7 * 24 * 60 * 60 * 1000,
    /** A claimed row older than this was abandoned by a leader that died. */
    staleAfterMs: 30 * 60 * 1000,
} as const

export interface ProjectExportRuntimeOptions {
    readonly database: DatabaseHandle
    readonly store: ProjectArchiveStore
    readonly media: MediaStore
    readonly now?: () => number
    readonly intervalMs?: number
    readonly batchSize?: number
    readonly generator?: string
    readonly onError?: (error: unknown, context: { readonly exportId?: string }) => void
}

/** A ReadableStream fed by a producer that waits when the consumer is behind. */
function streamFromProducer(
    produce: (write: (chunk: Uint8Array) => Promise<void>) => Promise<void>
): ReadableStream<Uint8Array> {
    let resume: (() => void) | undefined
    return new ReadableStream<Uint8Array>({
        start(controller) {
            void (async () => {
                try {
                    await produce(async chunk => {
                        controller.enqueue(chunk)
                        if ((controller.desiredSize ?? 0) > 0) return
                        await new Promise<void>(resolve => {
                            resume = resolve
                        })
                    })
                    controller.close()
                } catch (error) {
                    controller.error(error)
                }
            })()
        },
        pull() {
            const next = resume
            resume = undefined
            next?.()
        },
        cancel() {
            const next = resume
            resume = undefined
            next?.()
        },
    })
}

export function createProjectExportRuntime(options: ProjectExportRuntimeOptions) {
    const now = options.now ?? Date.now
    const intervalMs = options.intervalMs ?? projectExportDefaults.intervalMs
    const batchSize = options.batchSize ?? projectExportDefaults.batchSize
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

    async function build(projectId: string, exportId: string): Promise<void> {
        const objects = await mediaObjects(projectId)
        // `put` resolves with the stored metadata once the stream ends, so the
        // stream's own failure is what the caller sees.
        const stored = await options.media.put(
            `exports/${projectId}/${exportId}.zip`,
            streamFromProducer(async write => {
                await writeProjectArchive({
                    projectId,
                    store: options.store,
                    media: options.media,
                    mediaObjects: objects,
                    write,
                    now,
                    generator,
                })
            }),
            { contentType: 'application/zip' }
        )
        await options.store.markReady({
            id: exportId,
            mediaKey: `exports/${projectId}/${exportId}.zip`,
            bytes: stored.size,
            at: now(),
        })
    }

    async function tick(): Promise<void> {
        const stale = await options.store.requeueStale(now() - projectExportDefaults.staleAfterMs)
        if (stale > 0) console.info(`[postdot-export] requeued ${stale} abandoned archive(s)`)
        const claimed = await options.store.claimable(batchSize)
        for (const request of claimed) {
            if (request.status === 'ready') continue
            const started = await options.store.markRunning(request.id, now())
            if (!started) continue
            try {
                await build(request.projectId, request.id)
            } catch (error) {
                options.onError?.(error, { exportId: request.id })
                await options.store.markFailed({
                    id: request.id,
                    error: error instanceof Error ? error.message : String(error),
                    at: now(),
                })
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
