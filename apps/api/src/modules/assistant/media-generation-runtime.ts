import { createNetworkControlledBinaryFetcher } from '@postdot/custom-http'
import {
    MediaSourceCapacityError,
    type MediaAssetStore,
    type MediaGenerationClaimAction,
    type MediaGenerationJob,
    type MediaGenerationStore,
} from '@postdot/db'

import {
    VideoSubmitError,
    defaultVideoModelId,
    ingestGeneratedVideo,
    readVideoJobParameters,
    type VideoProviderAdapter,
} from './video-tools'

/**
 * The leased async media generation runner (Track A3), mirroring
 * `export-runtime.ts`: claim queued video jobs under a lease, renew by
 * heartbeat while polling, and fence completion by lease owner so a
 * superseded attempt can never finish the row.
 *
 * Submission is the money fence. Claiming a queued row writes
 * `effect_started_at` before the provider is called; a crash after that
 * fence parks the job as `submit_ambiguous` (recovery sweep at the top of
 * every tick) instead of submitting — and paying — twice. A running row
 * whose lease lapsed resumes polling with its stored provider id, which is
 * free. The clip itself is downloaded under SSRF and size bounds, then
 * ingested through the ordinary media pipeline with `ai-generated`
 * provenance before the job completes.
 */

export const mediaGenerationDefaults = {
    intervalMs: 10 * 1000,
    batchSize: 2,
    /** How long a claim lasts without a heartbeat before it can be taken over. */
    leaseMs: 5 * 60 * 1000,
    /** How often a claimed job renews its lease while polling. */
    heartbeatMs: 60 * 1000,
    /** Delay between two provider polls. */
    pollIntervalMs: 5 * 1000,
    /** Hard ceiling for one claim's polling; the job fails past it. */
    maxPollMs: 30 * 60 * 1000,
    /** A stalled result download gives up after this long. */
    downloadTimeoutMs: 120 * 1000,
    /** RAM ceiling for one buffered clip, whatever the media policy allows. */
    maxDownloadBytes: 64 * 1024 * 1024,
} as const

export interface MediaGenerationRuntimeOptions {
    readonly jobs: MediaGenerationStore
    readonly media: MediaAssetStore
    readonly adapter: VideoProviderAdapter
    /** Resolves the API key for a job's connection, or undefined when it is gone. */
    readonly resolveApiKey: (connectionId: string | null) => string | undefined
    /** Labs gate, read each tick: while off, queued jobs are never claimed. */
    readonly enabled?: () => Promise<boolean>
    readonly now?: () => number
    readonly newId?: () => string
    readonly intervalMs?: number
    readonly batchSize?: number
    readonly leaseMs?: number
    readonly heartbeatMs?: number
    readonly pollIntervalMs?: number
    readonly maxPollMs?: number
    readonly downloadTimeoutMs?: number
    readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
    /** Downloads a finished clip under `maxBytes`; oversize must throw. */
    readonly download?: (
        url: string,
        maxBytes: number,
        signal: AbortSignal
    ) => Promise<{ readonly bytes: Uint8Array; readonly contentType: string }>
    readonly onError?: (error: unknown, context: { readonly jobId?: string }) => void
}

const downloadableContentTypes: ReadonlySet<string> = new Set([
    'video/mp4',
    'application/octet-stream',
    '',
])

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new Error('aborted'))
            return
        }
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort)
            resolve()
        }, ms)
        const onAbort = () => {
            clearTimeout(timer)
            reject(new Error('aborted'))
        }
        signal.addEventListener('abort', onAbort, { once: true })
    })
}

async function defaultDownload(
    url: string,
    maxBytes: number,
    signal: AbortSignal
): Promise<{ readonly bytes: Uint8Array; readonly contentType: string }> {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        throw new Error('The generated video address is unreadable.')
    }
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '')
        throw new Error('The generated video must be downloaded over https.')
    const fetcher = createNetworkControlledBinaryFetcher({
        privateDestinations: [],
        maxResponseBytes: maxBytes,
    })
    const response = await fetcher(parsed, {
        method: 'GET',
        headers: { accept: 'video/mp4' },
        signal,
    })
    if (response.status < 200 || response.status >= 300)
        throw new Error(`The generated video download answered ${response.status}.`)
    if (response.bodyTruncated) throw new Error('The generated video is too large to store.')
    return {
        bytes: response.body,
        contentType: (response.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase(),
    }
}

export function createMediaGenerationRuntime(options: MediaGenerationRuntimeOptions) {
    const now = options.now ?? Date.now
    const newId = options.newId ?? (() => crypto.randomUUID())
    const intervalMs = options.intervalMs ?? mediaGenerationDefaults.intervalMs
    const batchSize = options.batchSize ?? mediaGenerationDefaults.batchSize
    const leaseMs = options.leaseMs ?? mediaGenerationDefaults.leaseMs
    const heartbeatMs = options.heartbeatMs ?? mediaGenerationDefaults.heartbeatMs
    const pollIntervalMs = options.pollIntervalMs ?? mediaGenerationDefaults.pollIntervalMs
    const maxPollMs = options.maxPollMs ?? mediaGenerationDefaults.maxPollMs
    const downloadTimeoutMs = options.downloadTimeoutMs ?? mediaGenerationDefaults.downloadTimeoutMs
    const sleep = options.sleep ?? defaultSleep
    const download = options.download ?? defaultDownload
    const leaseOwner = `media-generation:${newId()}`
    const stopped = new AbortController()
    let timer: ReturnType<typeof setInterval> | undefined
    let running: Promise<void> | undefined

    async function fail(jobId: string, message: string): Promise<void> {
        await options.jobs
            .failVideoJob({ id: jobId, leaseOwner, errorMessage: message, at: now() })
            .catch(error => options.onError?.(error, { jobId }))
    }

    async function drive(
        job: MediaGenerationJob,
        action: MediaGenerationClaimAction,
        lostLease: () => boolean
    ): Promise<void> {
        const signal = stopped.signal
        const apiKey = options.resolveApiKey(job.providerConnectionId)
        if (apiKey === undefined)
            throw new Error('The Google connection for this video is no longer available.')

        let externalJobId = job.externalJobId
        if (action === 'submit') {
            const parameters = readVideoJobParameters(job.parametersJson)
            let submitted: Awaited<ReturnType<VideoProviderAdapter['submit']>>
            try {
                submitted = await options.adapter.submit({
                    apiKey,
                    modelId: job.modelId ?? defaultVideoModelId,
                    prompt: job.prompt,
                    durationSeconds: parameters.durationSeconds,
                    aspectRatio: parameters.aspectRatio,
                    signal,
                })
            } catch (error) {
                if (signal.aborted || lostLease()) return
                // An ambiguous submit may have been charged: park it, never
                // fail-and-let-retry. A definite rejection fails cleanly.
                if (error instanceof VideoSubmitError && error.kind === 'ambiguous') {
                    await options.jobs
                        .markVideoJobSubmitAmbiguous({
                            id: job.id,
                            leaseOwner,
                            at: now(),
                        })
                        .catch(parkError => options.onError?.(parkError, { jobId: job.id }))
                    return
                }
                throw error
            }
            externalJobId = submitted.externalJobId
            const marked = await options.jobs.markRunning({
                id: job.id,
                externalJobId,
                at: now(),
            })
            if (!marked) return
        }
        if (externalJobId === null)
            throw new Error('The video job has no provider reference to poll.')

        const pollStartedAt = now()
        let ready:
            | Extract<Awaited<ReturnType<VideoProviderAdapter['poll']>>, { status: 'ready' }>
            | undefined
        while (ready === undefined) {
            if (signal.aborted || lostLease()) return
            const result = await options.adapter.poll({ apiKey, externalJobId, signal })
            if (result.status === 'failed') {
                await fail(job.id, result.message)
                return
            }
            if (result.status === 'ready') {
                ready = result
                break
            }
            if (now() - pollStartedAt > maxPollMs) {
                await fail(job.id, 'Video generation timed out waiting for the provider.')
                return
            }
            await sleep(pollIntervalMs, signal)
        }
        if (signal.aborted || lostLease()) return

        if (job.userId === null) {
            await fail(job.id, 'The person who asked for this video is no longer available.')
            return
        }
        const policy = await options.media.getUploadPolicy(job.projectId, job.userId)
        const maxBytes = Math.min(
            policy?.maxFileSize ?? 0,
            mediaGenerationDefaults.maxDownloadBytes
        )
        if (maxBytes <= 0) {
            await fail(job.id, 'The person who asked for this video can no longer store media.')
            return
        }

        let bytes: Uint8Array
        let contentType: string
        if (ready.inlineBytes !== undefined) {
            if (ready.mimeType !== 'video/mp4') {
                await fail(
                    job.id,
                    `The video provider returned an unsupported type (${ready.mimeType}).`
                )
                return
            }
            bytes = ready.inlineBytes
            contentType = 'video/mp4'
        } else if (ready.downloadUrl !== undefined) {
            const downloaded = await download(
                ready.downloadUrl,
                maxBytes,
                AbortSignal.any([signal, AbortSignal.timeout(downloadTimeoutMs)])
            )
            bytes = downloaded.bytes
            contentType = downloaded.contentType
            const declared = contentType.toLowerCase()
            if (!downloadableContentTypes.has(declared)) {
                await fail(job.id, `The generated video has an unsupported type (${declared}).`)
                return
            }
        } else {
            await fail(job.id, 'The video provider finished without returning a video.')
            return
        }
        if (bytes.byteLength === 0) {
            await fail(job.id, 'The video provider returned an empty video.')
            return
        }
        if (bytes.byteLength > maxBytes) {
            await fail(job.id, 'The generated video is too large to store.')
            return
        }
        if (signal.aborted || lostLease()) return
        // Re-assert ownership right before ingest: a suspended process whose
        // lease was taken over must not store a duplicate orphan asset. The
        // heartbeat itself is the check (fenced by owner and live lease).
        const stillMine = await options.jobs.heartbeatVideoJob({
            id: job.id,
            leaseOwner,
            at: now(),
            leaseExpiresAt: now() + leaseMs,
        })
        if (!stillMine || signal.aborted) return

        let mediaAssetId: string
        try {
            const ingested = await ingestGeneratedVideo(options.media, {
                projectId: job.projectId,
                userId: job.userId,
                jobId: job.id,
                bytes,
                contentType: 'video/mp4',
                prompt: job.prompt,
                model: job.modelId ?? defaultVideoModelId,
                generatedAt: new Date(now()).toISOString(),
            })
            mediaAssetId = ingested.mediaAssetId
        } catch (error) {
            if (error instanceof MediaSourceCapacityError)
                await fail(
                    job.id,
                    'The installation media budget is full, so the generated video was not stored.'
                )
            else
                await fail(
                    job.id,
                    `The generated video could not be stored: ${error instanceof Error ? error.message.slice(0, 300) : 'storage failed'}`
                )
            return
        }
        await options.jobs.completeVideoJob({
            id: job.id,
            leaseOwner,
            mediaAssetId,
            at: now(),
        })
    }

    async function process(
        job: MediaGenerationJob,
        action: MediaGenerationClaimAction
    ): Promise<void> {
        let lost = false
        // Renew the lease while polling, so a long generation is never
        // mistaken for abandoned. A failed renewal only stops this attempt
        // from finishing; the store's owner fence decides who completes.
        const heartbeat = setInterval(() => {
            const at = now()
            void options.jobs
                .heartbeatVideoJob({
                    id: job.id,
                    leaseOwner,
                    at,
                    leaseExpiresAt: at + leaseMs,
                })
                .then(renewed => {
                    if (!renewed) lost = true
                })
                .catch(error => options.onError?.(error, { jobId: job.id }))
        }, heartbeatMs)
        try {
            await drive(job, action, () => lost)
        } catch (error) {
            if (stopped.signal.aborted || lost) return
            options.onError?.(error, { jobId: job.id })
            await fail(
                job.id,
                `Video generation failed: ${error instanceof Error ? error.message.slice(0, 300) : 'the provider did not answer'}`
            )
        } finally {
            clearInterval(heartbeat)
        }
    }

    async function tick(): Promise<void> {
        // Park interrupted submissions first: a fenced row whose lease lapsed
        // may already have been charged and must never be submitted again.
        // Scoped to video so this 10s sweep never touches a live image job.
        await options.jobs
            .recoverInterruptedSubmissions({ at: now(), modality: 'video' })
            .catch(error => options.onError?.(error, {}))
        if (options.enabled !== undefined && !(await options.enabled())) return
        const claimable = await options.jobs.claimableVideoJobs(batchSize, now())
        for (const candidate of claimable) {
            if (stopped.signal.aborted) return
            const at = now()
            const action = await options.jobs.claimVideoJob({
                id: candidate.id,
                leaseOwner,
                at,
                leaseExpiresAt: at + leaseMs,
            })
            if (action === null) continue
            await process(candidate, action)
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
            stopped.abort()
            await running?.catch(() => undefined)
        },
    }
}

export type MediaGenerationRuntime = ReturnType<typeof createMediaGenerationRuntime>
