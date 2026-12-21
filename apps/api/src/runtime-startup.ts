/**
 * Background-runtime startup supervision.
 *
 * A leader that fails to start its runtimes (for example a transient S3
 * connection refusal during a rollout) must not sit idle forever: `/ready`
 * stays 503 and nothing retries until someone restarts the pod. This
 * supervisor reruns the startup attempt with exponential backoff while the
 * process still leads, and stops cleanly on shutdown or leadership loss.
 *
 * The attempt itself is supplied by the caller and must be safe to rerun
 * after a partial failure: runtimes that already started keep their guarded
 * `start()` a no-op, so a retry neither leaks a second timer nor double-starts.
 */
export type RuntimeStartupState =
    | 'idle'
    | 'starting'
    | 'waiting_to_retry'
    | 'started'
    | 'stopped'
    | 'failed'

export interface RuntimeStartupSupervisorOptions {
    /** One full startup attempt: startup reconciliation, then runtime starts. */
    readonly start: () => Promise<void>
    /** False once the process is shutting down or no longer leads. */
    readonly isActive: () => boolean
    /**
     * Called after a failed attempt. `delayMs` is the backoff before the
     * next attempt, or null when no further attempt will follow.
     */
    readonly onFailure?: (error: unknown, attempt: number, delayMs: number | null) => void
    readonly initialDelayMs?: number
    readonly maximumDelayMs?: number
    readonly backoffFactor?: number
    readonly maxAttempts?: number
    /** Injectable so tests control time instead of sleeping. */
    readonly sleep?: (delayMs: number, signal: AbortSignal) => Promise<void>
}

export interface RuntimeStartupSupervisor {
    readonly state: RuntimeStartupState
    readonly attempt: number
    /**
     * Runs the retry loop until startup succeeds, attempts are exhausted, or
     * the supervisor is stopped / inactive. Resolves in every case; repeated
     * calls while a run is active (or has started) return the same run.
     */
    start(): Promise<void>
    /** Cancels a pending retry wait and prevents any further attempt. */
    stop(): void
}

const defaultInitialDelayMs = 1_000
const defaultMaximumDelayMs = 30_000
const defaultBackoffFactor = 2

export function createRuntimeStartupSupervisor(
    options: RuntimeStartupSupervisorOptions
): RuntimeStartupSupervisor {
    const initialDelayMs = options.initialDelayMs ?? defaultInitialDelayMs
    const maximumDelayMs = options.maximumDelayMs ?? defaultMaximumDelayMs
    const backoffFactor = options.backoffFactor ?? defaultBackoffFactor
    const maxAttempts = options.maxAttempts ?? Number.POSITIVE_INFINITY
    if (!Number.isSafeInteger(initialDelayMs) || initialDelayMs <= 0) {
        throw new Error('Runtime startup initial delay must be a positive safe integer')
    }
    if (!Number.isSafeInteger(maximumDelayMs) || maximumDelayMs < initialDelayMs) {
        throw new Error('Runtime startup maximum delay must be a safe integer >= the initial delay')
    }
    if (!Number.isFinite(backoffFactor) || backoffFactor < 1) {
        throw new Error('Runtime startup backoff factor must be a finite number >= 1')
    }
    if (
        maxAttempts !== Number.POSITIVE_INFINITY &&
        (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1)
    ) {
        throw new Error('Runtime startup max attempts must be a positive safe integer')
    }
    const sleep = options.sleep ?? defaultSleep

    let state: RuntimeStartupState = 'idle'
    let attempt = 0
    let controller: AbortController | undefined
    let activeRun: Promise<void> | undefined
    let finishedRun: Promise<void> | undefined

    const delayAfterFailure = (failedAttempt: number): number =>
        Math.min(maximumDelayMs, Math.round(initialDelayMs * backoffFactor ** (failedAttempt - 1)))

    const execute = async (signal: AbortSignal): Promise<void> => {
        attempt = 0
        while (true) {
            if (signal.aborted || !options.isActive()) {
                state = 'stopped'
                return
            }
            attempt += 1
            state = 'starting'
            try {
                await options.start()
            } catch (error) {
                if (signal.aborted || !options.isActive()) {
                    state = 'stopped'
                    return
                }
                if (attempt >= maxAttempts) {
                    state = 'failed'
                    options.onFailure?.(error, attempt, null)
                    return
                }
                const delayMs = delayAfterFailure(attempt)
                state = 'waiting_to_retry'
                options.onFailure?.(error, attempt, delayMs)
                try {
                    await sleep(delayMs, signal)
                } catch {
                    state = 'stopped'
                    return
                }
                continue
            }
            state = signal.aborted || !options.isActive() ? 'stopped' : 'started'
            return
        }
    }

    return {
        get state() {
            return state
        },
        get attempt() {
            return attempt
        },
        start() {
            if (activeRun !== undefined) return activeRun
            if (state === 'started' && finishedRun !== undefined) return finishedRun
            controller = new AbortController()
            state = 'starting'
            const running = execute(controller.signal).finally(() => {
                if (activeRun === running) activeRun = undefined
            })
            activeRun = running
            finishedRun = running
            return running
        },
        stop() {
            if (state === 'started' || state === 'starting' || state === 'waiting_to_retry') {
                state = 'stopped'
            }
            controller?.abort()
        },
    }
}

function defaultSleep(delayMs: number, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
            reject(new Error('Runtime startup retry wait aborted'))
            return
        }
        const onAbort = () => {
            clearTimeout(timer)
            reject(new Error('Runtime startup retry wait aborted'))
        }
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort)
            resolve()
        }, delayMs)
        signal.addEventListener('abort', onAbort, { once: true })
    })
}
