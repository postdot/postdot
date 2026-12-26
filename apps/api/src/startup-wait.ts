/**
 * Bounded startup wait for late network dependencies (PostgreSQL, S3 media storage).
 *
 * When a container or pod starts a few seconds before its database or object
 * storage accepts connections, startup waits calmly with growing pauses and
 * logs one quiet line naming what is awaited. Non-transient failures (wrong
 * credentials, missing bucket or database, refused TLS certificate, lock
 * conflict) fail at once with their own error.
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

export interface WaitForStartupDependencyOptions<T> {
    readonly name: string
    readonly attempt: () => Promise<T>
    readonly initialDelayMs?: number
    readonly maximumDelayMs?: number
    readonly maxWaitMs?: number
    readonly backoffFactor?: number
    readonly signal?: AbortSignal
    /** Called once when the first transient failure triggers waiting. */
    readonly onWait?: (name: string) => void
    /** Injectable clock and sleep for deterministic unit tests. */
    readonly now?: () => number
    readonly sleep?: (delayMs: number, signal?: AbortSignal) => Promise<void>
}

/**
 * Returns true only for transient connectivity failures (refused port, DNS not
 * yet resolved, socket closed/timeout, or PostgreSQL starting up). Auth errors,
 * missing buckets/databases, TLS certificate refusals and unknown errors return
 * false so they fail immediately.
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

export async function waitForStartupDependency<T>(
    options: WaitForStartupDependencyOptions<T>
): Promise<T> {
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
            throw new Error(`Startup wait for ${options.name} aborted`)
        }
        attempts += 1
        try {
            return await options.attempt()
        } catch (error) {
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
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error('Startup wait aborted'))
            return
        }
        const onAbort = () => {
            clearTimeout(timer)
            reject(new Error('Startup wait aborted'))
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, delayMs)
        signal?.addEventListener('abort', onAbort, { once: true })
    })
}
