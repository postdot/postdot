/**
 * One fixed-window counter per key.
 *
 * The API keeps these in process memory: a self-hosted installation runs one
 * instance, and a limit that a restart clears is still enough to stop a link or a
 * sign-in form from being guessed at speed. Two instance workers that change this
 * must move the counter to the database first.
 */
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
            return true
        }
        ;(window as { count: number }).count += 1
        return window.count <= this.limit
    }
}

/** The client this request came from, as the root IP policy recorded it. */
export function rateLimitKey(request: Request, scope: string): string {
    return `${scope}:${request.headers.get('x-postdot-client-ip') ?? 'direct'}`
}
