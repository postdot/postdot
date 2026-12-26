/**
 * Bounded startup waits for late network dependencies (PostgreSQL, S3 media storage).
 *
 * When a container or pod starts a few seconds before its database or object
 * storage accepts connections, startup waits calmly with growing pauses and
 * logs one quiet line naming what is awaited:
 *
 * - PostgreSQL (`waitForStartupDependency`): bounded wait with a clear final
 *   timeout error; non-transient errors (wrong credentials, missing database,
 *   refused TLS certificate, lock conflict) fail at once with their own error.
 * - S3 media storage (`waitForStartupReachability`): waits only for the
 *   endpoint to be reachable and never blocks startup on S3 answers (including
 *   AccessDenied, missing bucket, or wrong key). After the wait budget, logs
 *   one clear error line and continues startup as before.
 *
 * Both return a clean aborted status when their AbortSignal fires, so SIGTERM
 * during startup stops quietly with exit code 0.
 */

const transientErrorCodes = new Set([
    // Bun PostgreSQL client
    'ERR_POSTGRES_CONNECTION_REFUSED',
    'ERR_POSTGRES_CONNECTION_CLOSED',
    'ERR_POSTGRES_CONNECTION_TIMEOUT',
    // Bun S3 / fetch / TCP socket
    'ConnectionRefused',
    'ConnectionClosed',
    'FailedToOpenSocket',
    'DNSResolveFailed',
    'Timeout',
    // POSIX / Node network codes
    'ECONNREFUSED',
    'ECONNRESET',
    'EHOSTUNREACH',
    'ENETUNREACH',
    'ETIMEDOUT',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EPIPE',
])

const transientPostgresSqlStates = new Set([
    '57P03', // cannot_connect_now (database system is starting up)
    '08001', // unable to establish SQL connection
    '08006', // connection_failure
])

const tlsErrorPattern = /tls|ssl|cert|certificate|x509/i

export const defaultStartupInitialDelayMs = 250
export const defaultStartupMaximumDelayMs = 5_000
export const defaultStartupMaxWaitMs = 30_000
export const defaultStartupBackoffFactor = 2
export const defaultStartupProbeTimeoutMs = 5_000

export class StartupDependencyTimeoutError extends Error {
    readonly dependency: string
    readonly waitedMs: number
    readonly attempts: number

    constructor(dependency: string, waitedMs: number, attempts: number, cause: unknown) {
        const detail = errorSummary(cause)
        const seconds = Math.max(1, Math.round(waitedMs / 1000))
        super(`${dependency} did not become reachable within ${seconds}s: ${detail}`, { cause })
        this.name = 'StartupDependencyTimeoutError'
        this.dependency = dependency
        this.waitedMs = waitedMs
        this.attempts = attempts
    }
}

export interface StartupWaitTimingOptions {
    readonly name: string
    readonly initialDelayMs?: number
    readonly maximumDelayMs?: number
    readonly maxWaitMs?: number
    readonly backoffFactor?: number
    readonly signal?: AbortSignal
    /** Called once when the first transient failure triggers waiting. */
    readonly onWait?: (name: string) => void
    /** Injectable clock and sleep for deterministic unit tests. */
    readonly now?: () => number
    /** Resolves when the pause elapses or when `signal` aborts. */
    readonly sleep?: (delayMs: number, signal?: AbortSignal) => Promise<void>
}

export interface WaitForStartupDependencyOptions<T> extends StartupWaitTimingOptions {
    readonly attempt: () => Promise<T>
}

export type WaitForStartupDependencyResult<T> =
    | { readonly status: 'ready'; readonly value: T }
    | { readonly status: 'aborted' }

export interface WaitForStartupReachabilityOptions extends StartupWaitTimingOptions {
    readonly probe: () => Promise<void>
    /** One silent endpoint (packets dropped, no answer) must not hold the start. */
    readonly probeTimeoutMs?: number
    /** Called once if the wait budget expires without reaching the endpoint. */
    readonly onTimeout?: (message: string, cause: unknown) => void
}

export type WaitForStartupReachabilityResult =
    | { readonly status: 'reachable' }
    | { readonly status: 'timed_out' }
    | { readonly status: 'aborted' }

/**
 * Returns true only for transient connectivity failures (refused port, DNS not
 * yet resolved, socket closed/timeout, or PostgreSQL starting up). Auth errors,
 * missing buckets/databases, TLS certificate refusals and unknown errors return
 * false.
 */
export function isTransientStartupError(error: unknown): boolean {
    const chain = unwrapErrorChain(error)
    for (const item of chain) {
        const code = readStringProperty(item, 'code')
        const errno = readStringProperty(item, 'errno')
        if (
            (code !== undefined && tlsErrorPattern.test(code)) ||
            (errno !== undefined && tlsErrorPattern.test(errno))
        ) {
            return false
        }
    }
    for (const item of chain) {
        const code = readStringProperty(item, 'code')
        if (code !== undefined && transientErrorCodes.has(code)) return true
        const errno = readStringProperty(item, 'errno')
        if (errno !== undefined && transientErrorCodes.has(errno)) return true
        if (errno !== undefined && transientPostgresSqlStates.has(errno)) return true
    }
    return false
}

/**
 * Waits for a required startup dependency (PostgreSQL). Non-transient errors
 * fail at once; exhausting the wait budget throws `StartupDependencyTimeoutError`;
 * aborting returns `{ status: 'aborted' }` cleanly.
 */
export async function waitForStartupDependency<T>(
    options: WaitForStartupDependencyOptions<T>
): Promise<WaitForStartupDependencyResult<T>> {
    const initialDelayMs = options.initialDelayMs ?? defaultStartupInitialDelayMs
    const maximumDelayMs = options.maximumDelayMs ?? defaultStartupMaximumDelayMs
    const maxWaitMs = options.maxWaitMs ?? defaultStartupMaxWaitMs
    const backoffFactor = options.backoffFactor ?? defaultStartupBackoffFactor
    const now = options.now ?? Date.now
    const sleep = options.sleep ?? defaultSleep
    const onWait =
        options.onWait ?? (name => console.info(`[postdot-startup] waiting for ${name}...`))

    const startedAt = now()
    let attempts = 0
    let announced = false

    while (true) {
        if (options.signal?.aborted) {
            return { status: 'aborted' }
        }
        attempts += 1
        try {
            const value = await options.attempt()
            return { status: 'ready', value }
        } catch (error) {
            if (options.signal?.aborted) {
                return { status: 'aborted' }
            }
            if (!isTransientStartupError(error)) {
                throw error
            }
            const elapsedMs = Math.max(0, now() - startedAt)
            const remainingMs = maxWaitMs - elapsedMs
            if (remainingMs <= 0) {
                throw new StartupDependencyTimeoutError(options.name, maxWaitMs, attempts, error)
            }
            if (!announced) {
                announced = true
                onWait(options.name)
            }
            const plannedDelayMs = Math.min(
                maximumDelayMs,
                Math.round(initialDelayMs * backoffFactor ** (attempts - 1))
            )
            const delayMs = Math.min(plannedDelayMs, remainingMs)
            await sleep(delayMs, options.signal)
        }
    }
}

/**
 * Waits for an endpoint (S3 media storage) to become reachable without deciding
 * whether startup succeeds. Any non-transient answer from the endpoint (such as
 * NoSuchKey, AccessDenied, NoSuchBucket or InvalidAccessKeyId) counts as
 * reachable and lets startup continue with its normal behavior. If the wait
 * budget expires, logs one clear error line and returns `{ status: 'timed_out' }`.
 */
export async function waitForStartupReachability(
    options: WaitForStartupReachabilityOptions
): Promise<WaitForStartupReachabilityResult> {
    const initialDelayMs = options.initialDelayMs ?? defaultStartupInitialDelayMs
    const maximumDelayMs = options.maximumDelayMs ?? defaultStartupMaximumDelayMs
    const maxWaitMs = options.maxWaitMs ?? defaultStartupMaxWaitMs
    const backoffFactor = options.backoffFactor ?? defaultStartupBackoffFactor
    const now = options.now ?? Date.now
    const sleep = options.sleep ?? defaultSleep
    const onWait =
        options.onWait ?? (name => console.info(`[postdot-startup] waiting for ${name}...`))
    const onTimeout =
        options.onTimeout ?? (message => console.error(`[postdot-startup] ${message}`))

    const startedAt = now()
    let attempts = 0
    let announced = false

    while (true) {
        if (options.signal?.aborted) {
            return { status: 'aborted' }
        }
        attempts += 1
        try {
            await answerWithin(
                options.probe(),
                options.probeTimeoutMs ?? defaultStartupProbeTimeoutMs
            )
            return { status: 'reachable' }
        } catch (error) {
            if (options.signal?.aborted) {
                return { status: 'aborted' }
            }
            if (!isTransientStartupError(error)) {
                return { status: 'reachable' }
            }
            const elapsedMs = Math.max(0, now() - startedAt)
            const remainingMs = maxWaitMs - elapsedMs
            if (remainingMs <= 0) {
                const seconds = Math.max(1, Math.round(maxWaitMs / 1000))
                const detail = errorSummary(error)
                onTimeout(
                    `${options.name} did not become reachable within ${seconds}s: ${detail}; continuing startup`,
                    error
                )
                return { status: 'timed_out' }
            }
            if (!announced) {
                announced = true
                onWait(options.name)
            }
            const plannedDelayMs = Math.min(
                maximumDelayMs,
                Math.round(initialDelayMs * backoffFactor ** (attempts - 1))
            )
            const delayMs = Math.min(plannedDelayMs, remainingMs)
            await sleep(delayMs, options.signal)
        }
    }
}

async function answerWithin(answer: Promise<void>, timeoutMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const silence = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(Object.assign(new Error('no answer'), { code: 'Timeout' })),
            timeoutMs
        )
    })
    try {
        await Promise.race([answer, silence])
    } finally {
        clearTimeout(timer)
    }
}

function unwrapErrorChain(error: unknown): unknown[] {
    const chain: unknown[] = []
    let current: unknown = error
    for (let depth = 0; depth < 4 && current !== undefined && current !== null; depth += 1) {
        if (chain.includes(current)) break
        chain.push(current)
        current =
            typeof current === 'object' && 'cause' in current
                ? (current as { readonly cause?: unknown }).cause
                : undefined
    }
    return chain
}

function readStringProperty(value: unknown, key: string): string | undefined {
    if (typeof value !== 'object' || value === null || !(key in value)) return undefined
    const candidate = (value as Record<string, unknown>)[key]
    return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined
}

function errorSummary(error: unknown): string {
    if (error instanceof Error) {
        const code = readStringProperty(error, 'code')
        if (code !== undefined && !error.message.includes(code)) {
            return `${error.message} (${code})`
        }
        return error.message
    }
    return String(error)
}

function defaultSleep(delayMs: number, signal?: AbortSignal): Promise<void> {
    return new Promise<void>(resolve => {
        if (signal?.aborted) {
            resolve()
            return
        }
        const onAbort = () => {
            clearTimeout(timer)
            resolve()
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, delayMs)
        signal?.addEventListener('abort', onAbort, { once: true })
    })
}
