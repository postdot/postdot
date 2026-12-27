import type { MediaAssetStore } from '@postdot/db'
import { createLocalMediaStore, createS3MediaStore, type MediaStore } from '@postdot/media'

import type { PostdotConfig } from '../../config'

const defaultMediaReconciliationIntervalMs = 60_000

function createConfiguredS3Client(s3: NonNullable<PostdotConfig['media']['s3']>): Bun.S3Client {
    return new Bun.S3Client({
        bucket: s3.bucket,
        accessKeyId: s3.accessKeyId,
        secretAccessKey: s3.secretAccessKey,
        ...(s3.region === undefined ? {} : { region: s3.region }),
        ...(s3.endpoint === undefined ? {} : { endpoint: s3.endpoint }),
        ...(s3.sessionToken === undefined ? {} : { sessionToken: s3.sessionToken }),
    })
}

export function createConfiguredMediaStore(config: PostdotConfig['media']): MediaStore {
    if (config.driver === 'local') {
        return createLocalMediaStore({
            storeId: config.storeId,
            rootDirectory: config.directory,
            maxObjectBytes: config.maxObjectBytes,
        })
    }

    if (config.s3 === undefined) {
        throw new Error('S3 media storage configuration is missing')
    }

    const client = createConfiguredS3Client(config.s3)

    return createS3MediaStore({
        storeId: config.storeId,
        maxObjectBytes: config.maxObjectBytes,
        client,
        prefix: config.s3.prefix,
    })
}

/**
 * Sends a read-only HEAD request (`stat`) for a probe key to check whether the
 * S3 endpoint is reachable at startup. Uses the same object-read permission as
 * `S3MediaStore` (no ListBucket permission, no write to the bucket). Any HTTP
 * response from S3 (including NoSuchKey or AccessDenied) means the endpoint is
 * reachable; only connection-level errors trigger the startup wait.
 */
export async function probeConfiguredS3MediaStore(config: PostdotConfig['media']): Promise<void> {
    if (config.driver !== 's3') return
    if (config.s3 === undefined) {
        throw new Error('S3 media storage configuration is missing')
    }
    const client = createConfiguredS3Client(config.s3)
    const prefix = config.s3.prefix?.replace(/^\/+|\/+$/g, '')
    const key = prefix ? `${prefix}/.postdot-startup-probe` : '.postdot-startup-probe'
    await client.file(key).stat()
}

export type MediaReconciliationRuntimeState =
    | 'idle'
    | 'started'
    | 'running'
    | 'recovering'
    | 'stopped'
    | 'failed'

export interface MediaReconciliationRuntime {
    readonly state: MediaReconciliationRuntimeState
    start(): void
    stop(): Promise<void>
}

export interface MediaReconciliationRuntimeOptions {
    readonly intervalMs?: number
    readonly onError?: (error: unknown) => void
}

export function createMediaReconciliationRuntime(
    media: Pick<MediaAssetStore, 'reconcile'>,
    options: MediaReconciliationRuntimeOptions = {}
): MediaReconciliationRuntime {
    const intervalMs = options.intervalMs ?? defaultMediaReconciliationIntervalMs
    if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) {
        throw new Error('Media reconciliation interval must be a positive safe integer')
    }

    let timer: ReturnType<typeof setInterval> | undefined
    let running = false
    let activeReconciliation: Promise<void> | null = null
    let recoveryRequired = false
    let state: MediaReconciliationRuntimeState = 'idle'
    const handleError = options.onError ?? defaultMediaReconciliationErrorHandler

    const reconcile = (): Promise<void> => {
        if (running) return activeReconciliation ?? Promise.resolve()
        running = true
        state = recoveryRequired ? 'recovering' : 'running'
        const run = (async () => {
            try {
                await media.reconcile()
                recoveryRequired = false
                if (timer !== undefined) state = 'started'
            } catch (error) {
                recoveryRequired = true
                state = timer === undefined ? 'stopped' : 'failed'
                handleError(error)
            } finally {
                running = false
            }
        })()
        activeReconciliation = run
        return run
    }

    return {
        get state() {
            return state
        },
        start() {
            if (timer !== undefined) return
            timer = setInterval(() => void reconcile(), intervalMs)
            state = recoveryRequired ? 'recovering' : 'started'
        },
        stop() {
            if (timer === undefined) return activeReconciliation ?? Promise.resolve()
            clearInterval(timer)
            timer = undefined
            state = 'stopped'
            return activeReconciliation ?? Promise.resolve()
        },
    }
}

function defaultMediaReconciliationErrorHandler(error: unknown): void {
    console.error('[postdot-media] reconciliation failed', error)
}
