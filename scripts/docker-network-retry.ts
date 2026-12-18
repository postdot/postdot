// cspell:words toomanyrequests
/**
 * Bounded retry for Docker commands whose only network step is an image pull.
 *
 * A registry can drop a connection mid-pull (`connection reset by peer`, a TLS
 * handshake timeout), and the same command succeeds immediately afterwards. That
 * is infrastructure, not the change under test, so the pull is attempted again a
 * bounded number of times. A real build or runtime failure keeps its single
 * attempt and its output, so a defective image is never masked by a retry.
 */

/** The bounded number of attempts a pull-related command may take. */
export const DEFAULT_NETWORK_ATTEMPTS = 3

/** The bounded wait before the next attempt, grown by the attempt number. */
export const DEFAULT_NETWORK_RETRY_DELAY_MS = 2_000

const networkSignatures = [
    'connection reset by peer',
    'net/http: request canceled',
    'net/http: tls handshake timeout',
    'tls handshake timeout',
    'i/o timeout',
    'temporary failure in name resolution',
    'failed to do request',
    'unexpected eof',
    'toomanyrequests',
    'no such host',
    'connection refused',
]

/** True when the output names a transport failure that another attempt can survive. */
export function isNetworkPullFailure(output: string): boolean {
    const text = output.toLowerCase()
    return networkSignatures.some(signature => text.includes(signature))
}

export interface NetworkRetryOptions {
    /** The bounded attempt count, at least one. */
    readonly attempts?: number
    /** The wait before the second attempt; later waits grow with the attempt number. */
    readonly delayMs?: number
    readonly sleep?: (milliseconds: number) => Promise<void>
    readonly onRetry?: (attempt: number, output: string) => void
}

export interface AttemptResult {
    readonly status: number
    readonly output: string
}

/**
 * Runs `run` again while it failed on the network, up to the attempt bound. Returns the
 * final result, successful or not, so the caller keeps its own failure message.
 */
export async function runWithNetworkRetry<T extends AttemptResult>(
    run: (attempt: number) => Promise<T>,
    options: NetworkRetryOptions = {}
): Promise<T> {
    const attempts = Math.max(1, options.attempts ?? DEFAULT_NETWORK_ATTEMPTS)
    const delayMs = options.delayMs ?? DEFAULT_NETWORK_RETRY_DELAY_MS
    const sleep = options.sleep ?? (milliseconds => Bun.sleep(milliseconds))

    let result = await run(1)
    for (let attempt = 2; attempt <= attempts; attempt += 1) {
        if (result.status === 0 || !isNetworkPullFailure(result.output)) break
        options.onRetry?.(attempt, result.output)
        await sleep(delayMs * (attempt - 1))
        result = await run(attempt)
    }
    return result
}
