/**
 * Controlled shutdown diagnostics.
 *
 * Shutdown failures are logged outside any request context, so they use the
 * same shape as the provider error convention: an error name plus a redacted
 * message (bearer material and secrets removed, whitespace collapsed,
 * bounded length). Raw exception text is never logged.
 */
export interface ShutdownErrorDetails {
    readonly step: string
    readonly name: string
    readonly message: string
}

/** Process exit contract for the server shutdown path in `index.ts`. */
export type ShutdownExitCode =
    /** Every drain completed and the final cleanup released the lock. */
    | 0
    /** A drain step failed; final cleanup was still attempted. */
    | 1
    /** Final cleanup is incomplete: closing SQLite failed, or the runtime
     * lock marker remains (release threw or reported a retained marker). A
     * retained lock keeps the fail-closed exclusion. */
    | 2

/**
 * Default budget for draining active work and HTTP requests on shutdown.
 * Combined with the 500 ms force-stop and 1 500 ms database-close budgets
 * (8 500 ms worst case), this fits inside Docker's 10-second default stop
 * timeout (as well as Kubernetes and systemd grace periods) while leaving
 * headroom to release the runtime lock before SIGKILL.
 */
export const DEFAULT_SHUTDOWN_DRAIN_TIMEOUT_MS = 6_500

/**
 * Default budget for closing asynchronous database connections (PostgreSQL)
 * after the drain finishes. SQLite closes synchronously.
 */
export const DEFAULT_SHUTDOWN_DATABASE_CLOSE_TIMEOUT_MS = 1_500

const FORCE_STOP_TIMEOUT_MS = 500

export interface ShutdownDependencies {
    /**
     * Cancels a pending background-runtime startup retry, when one exists.
     * Called before any drain so a retry cannot start runtimes mid-drain.
     */
    readonly cancelRuntimeStartup?: () => void
    /**
     * Ends all live SSE streams and WebSockets immediately when shutdown begins,
     * before worker draining or server stop waits on open connections.
     */
    readonly closeStreams?: () => void
    readonly stopWorker: () => Promise<void>
    readonly stopMediaMaintenance: () => Promise<void>
    readonly stopNotificationProjection: () => Promise<void> | void
    readonly stopRealtime: () => Promise<void> | void
    readonly clearCommitObserver: () => void
    readonly stopServer: () => Promise<void> | void
    /**
     * Force-closes remaining HTTP connections if the graceful drain hits its
     * deadline or fails before `stopServer` finishes.
     */
    readonly forceStopServer?: () => Promise<void> | void
    readonly flushTelemetry?: () => Promise<void> | void
    readonly closeDatabase: () => Promise<void> | void
    /** Returns true when no runtime marker remains after the call. */
    readonly releaseRuntimeLock: () => boolean
    readonly exit: (code: ShutdownExitCode) => void
    readonly drainTimeoutMs?: number
    readonly closeDatabaseTimeoutMs?: number
    readonly log?: (message: string, details?: string) => void
}

/**
 * The dependency set of the shutdown path, with assignable steps.
 *
 * The API runtime creates its resources gradually, so the drain has to be
 * able to run before every step exists. A step that is not assigned yet
 * corresponds to a resource that does not exist yet.
 */
export type MutableShutdownDependencies = {
    -readonly [Key in keyof ShutdownDependencies]: ShutdownDependencies[Key]
}

/**
 * Creates the dependency set of a shutdown path whose resources appear over
 * time.
 *
 * Every resource step starts as a no-op and is replaced by the real step as
 * soon as its resource exists. The two process-level steps are explicit: the
 * runtime marker release and the process exit.
 */
export function createShutdownDependencies(
    releaseRuntimeLock: () => boolean,
    exit: (code: ShutdownExitCode) => void
): MutableShutdownDependencies {
    return {
        cancelRuntimeStartup: () => {},
        closeStreams: () => {},
        stopWorker: async () => {},
        stopMediaMaintenance: async () => {},
        stopNotificationProjection: () => {},
        stopRealtime: () => {},
        clearCommitObserver: () => {},
        stopServer: () => {},
        forceStopServer: () => {},
        flushTelemetry: () => {},
        closeDatabase: () => {},
        releaseRuntimeLock,
        exit,
    }
}

/**
 * Builds the process-signal shutdown path. Live streams end immediately, then
 * draining runs under a bounded deadline so a stuck worker or slow request
 * cannot stall shutdown past Docker/Kubernetes/systemd grace periods.
 *
 * Drain failures and timeouts are fail-fast: remaining drains are skipped,
 * any open HTTP server is force-stopped, and the bounded database close and
 * single token-checked lock release are always attempted before exiting.
 *
 * The caller exits explicitly rather than relying on natural event-loop
 * exit, because background runtimes may own timers that are never cleared.
 */
export function createShutdownHandler(
    dependencies: ShutdownDependencies
): (signal: NodeJS.Signals, minimumExitCode?: ShutdownExitCode) => Promise<void> {
    const log = dependencies.log ?? defaultShutdownLog
    const drainTimeoutMs = dependencies.drainTimeoutMs ?? DEFAULT_SHUTDOWN_DRAIN_TIMEOUT_MS
    const closeDatabaseTimeoutMs =
        dependencies.closeDatabaseTimeoutMs ?? DEFAULT_SHUTDOWN_DATABASE_CLOSE_TIMEOUT_MS
    let shuttingDown = false

    // A drain started for a failure (lost topology lock) exits non-zero even
    // when every step succeeds, so a supervisor restarts the process.
    return async (signal, minimumExitCode = 0) => {
        if (shuttingDown) return
        shuttingDown = true

        log(`${signal} received; draining worker and runtimes`)
        let exitCode: ShutdownExitCode = minimumExitCode
        let step = 'runtime-startup-cancel'
        let serverStopped = false
        let drainTimedOut = false

        const drainSteps: readonly (readonly [string, () => Promise<void> | void])[] = [
            ['runtime-startup-cancel', () => dependencies.cancelRuntimeStartup?.()],
            ['streams-close', () => dependencies.closeStreams?.()],
            ['worker-stop', () => dependencies.stopWorker()],
            ['media-maintenance-stop', () => dependencies.stopMediaMaintenance()],
            ['commit-observer-clear', () => dependencies.clearCommitObserver()],
            ['notification-projection-stop', () => dependencies.stopNotificationProjection()],
            ['realtime-stop', () => dependencies.stopRealtime()],
            [
                'server-stop',
                async () => {
                    await dependencies.stopServer()
                    serverStopped = true
                },
            ],
            ...(dependencies.flushTelemetry
                ? ([['telemetry-flush', () => dependencies.flushTelemetry?.()]] as const)
                : []),
        ]

        const runDrain = async () => {
            for (const [name, action] of drainSteps) {
                if (drainTimedOut) return
                step = name
                await action()
            }
        }

        try {
            await withShutdownTimeout(
                runDrain(),
                drainTimeoutMs,
                () => step,
                () => {
                    drainTimedOut = true
                }
            )
        } catch (error) {
            exitCode = Math.max(exitCode, 1) as ShutdownExitCode
            const failedStep = error instanceof ShutdownTimeoutError ? error.step : step
            log(
                error instanceof ShutdownTimeoutError ? 'drain timed out' : 'drain failed',
                JSON.stringify(describeShutdownError(failedStep, error))
            )
            if (!serverStopped && dependencies.forceStopServer) {
                try {
                    await withShutdownTimeout(
                        Promise.resolve(dependencies.forceStopServer()),
                        FORCE_STOP_TIMEOUT_MS,
                        () => 'server-force-stop'
                    )
                } catch (forceError) {
                    log(
                        'server force-stop failed',
                        JSON.stringify(describeShutdownError('server-force-stop', forceError))
                    )
                }
            }
        }
        let databaseCloseTimedOut = false
        try {
            await withShutdownTimeout(
                Promise.resolve(dependencies.closeDatabase()),
                closeDatabaseTimeoutMs,
                () => 'database-close'
            )
        } catch (error) {
            exitCode = 2
            databaseCloseTimedOut = error instanceof ShutdownTimeoutError
            log(
                'database close failed',
                JSON.stringify(describeShutdownError('database-close', error))
            )
        }
        // If an asynchronous database close timed out, the handle is still open
        // in-process: keep the marker fail-closed and exit 2 so the next start
        // only takes over after the OS ends this process and releases its hold.
        if (!databaseCloseTimedOut) {
            try {
                if (!dependencies.releaseRuntimeLock()) {
                    exitCode = 2
                    log(
                        'runtime lock release failed',
                        JSON.stringify({
                            step: 'runtime-lock-release',
                            name: 'LockNotReleased',
                            message: 'The runtime marker remains after release',
                        } satisfies ShutdownErrorDetails)
                    )
                }
            } catch (error) {
                exitCode = 2
                log(
                    'runtime lock release failed',
                    JSON.stringify(describeShutdownError('runtime-lock-release', error))
                )
            }
        }
        log(`shutdown complete with exit code ${exitCode}`)
        dependencies.exit(exitCode)
    }
}

class ShutdownTimeoutError extends Error {
    readonly step: string

    constructor(step: string, timeoutMs: number) {
        super(`Step ${step} exceeded ${timeoutMs}ms shutdown limit`)
        this.name = 'ShutdownTimeoutError'
        this.step = step
    }
}

function withShutdownTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    currentStep: () => string,
    onTimeout?: () => void
): Promise<T> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
            onTimeout?.()
            reject(new ShutdownTimeoutError(currentStep(), timeoutMs))
        }, timeoutMs)
        timer.unref?.()
        promise.then(
            value => {
                clearTimeout(timer)
                resolve(value)
            },
            error => {
                clearTimeout(timer)
                reject(error)
            }
        )
    })
}

function defaultShutdownLog(message: string, details?: string): void {
    console.error(
        details === undefined
            ? `[postdot-shutdown] ${message}`
            : `[postdot-shutdown] ${message} ${details}`
    )
}

export function describeShutdownError(step: string, error: unknown): ShutdownErrorDetails {
    if (!(error instanceof Error)) {
        return {
            step,
            name: 'UnknownError',
            message: 'The shutdown step did not provide an Error instance',
        }
    }

    return { step, name: sanitizeErrorName(error), message: redactShutdownMessage(error.message) }
}

function sanitizeErrorName(error: Error): string {
    const name = error.constructor.name
    return /^[A-Za-z_$][\w$]{0,63}$/.test(name) ? name : 'Error'
}

function redactShutdownMessage(message: string): string {
    return message
        .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
        .replace(
            /\b(access_token|refresh_token|client_secret|code_verifier|authorization_code|state)=\S+/gi,
            '$1=[redacted]'
        )
        .replace(/\s+/g, ' ')
        .slice(0, 500)
}
