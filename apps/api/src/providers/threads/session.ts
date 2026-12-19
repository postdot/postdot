import { isThreadsUserId } from '@postdot/threads'

export interface ThreadsProviderSession {
    readonly issuedAt: number
    readonly userId: string
}

/**
 * Reads the encrypted issuance metadata written by the connection flow. A corrupt
 * session never yields a guessed issuance time. Shared by the publication worker
 * and the connection health job, which renew the same token under the same rules.
 */
export function parseThreadsProviderSession(value: string | null): ThreadsProviderSession | null {
    if (value === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        return null
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    const session = parsed as Record<string, unknown>
    if (session.version !== 1) return null
    const issuedAt = session.issuedAt
    if (typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt) || issuedAt < 0) return null
    if (!isThreadsUserId(session.userId)) return null
    return { issuedAt, userId: session.userId }
}
