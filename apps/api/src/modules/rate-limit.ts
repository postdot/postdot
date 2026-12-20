/**
 * One fixed-window counter per key.
 *
 * The API keeps these in process memory: a self-hosted installation runs one
 * instance, and a limit that a restart clears is still enough to stop a link or a
 * sign-in form from being guessed at speed. Two instance workers that change this
 * must move the counter to the database first.
 */
const evictionThreshold = 1024
const hardEntryCap = 4096

export class FixedWindowRateLimiter {
    private readonly windows = new Map<string, { readonly count: number; resetAt: number }>()

    public constructor(
        private readonly limit: number,
        private readonly windowMs: number
    ) {}

    public allow(key: string, now: number): boolean {
        const window = this.windows.get(key)
        if (window === undefined || now >= window.resetAt) {
            this.windows.set(key, { count: 1, resetAt: now + this.windowMs })
            this.evictExpired(now)
            return true
        }
        ;(window as { count: number }).count += 1
        return window.count <= this.limit
    }

    /**
     * Bounds memory on public surfaces (demo sessions): expired windows are
     * pruned once the map grows past the threshold, and a hard cap on fresh
     * entries keeps an IP-rotating flood inside one window from growing it
     * without limit (oldest windows are dropped first).
     */
    private evictExpired(now: number): void {
        if (this.windows.size <= evictionThreshold) return
        for (const [key, window] of this.windows) {
            if (now >= window.resetAt) this.windows.delete(key)
        }
        if (this.windows.size <= hardEntryCap) return
        let excess = this.windows.size - hardEntryCap
        for (const key of this.windows.keys()) {
            if (excess <= 0) break
            this.windows.delete(key)
            excess -= 1
        }
    }
}

/** The client this request came from, as the root IP policy recorded it. */
export function rateLimitKey(request: Request, scope: string): string {
    return `${scope}:${request.headers.get('x-postdot-client-ip') ?? 'direct'}`
}
