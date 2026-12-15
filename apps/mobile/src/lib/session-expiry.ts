/**
 * One expiry per session.
 *
 * Several screens read at the same time and each read passes through the same
 * shared query cache, so a stored secret the server no longer accepts fails
 * every one of them within a few frames. Each failure is a 401 and every
 * screen answers it by ending the session, which would clear the query cache
 * and the secure store once per screen, and re-render the app repeatedly on
 * the way back to Connect.
 *
 * The gate makes that one teardown: the first 401 runs it, a 401 that arrives
 * while it is still running waits for the same work instead of starting a
 * second one, and every later 401 is answered from the already-ended state.
 * A new sign-in resets the gate, so the next session can expire once too.
 */

export class SessionExpiryGate {
    private ended = false
    private teardown: Promise<void> | null = null

    /**
     * End the session at most once. Resolves true for the call that ran the
     * teardown, false for one that found the session already ended.
     */
    async end(teardown: () => Promise<void>): Promise<boolean> {
        if (this.ended) {
            // A reader that answers during the teardown waits for it rather
            // than returning before the app has left the session.
            await this.teardown?.catch(() => undefined)
            return false
        }
        this.ended = true
        const running = teardown()
        this.teardown = running
        try {
            await running
        } finally {
            this.teardown = null
        }
        return true
    }

    /** A new sign-in starts a new session. */
    reset(): void {
        this.ended = false
    }

    get isEnded(): boolean {
        return this.ended
    }
}
