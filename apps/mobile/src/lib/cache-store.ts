import type { QueryCache, StoredQuery } from './query-cache'
import type { KeyValueStorage } from './storage'

/**
 * Keeps the last answers between two launches, so the app opens on the posts
 * it showed instead of on nothing, with or without a network. What is read
 * back is old by definition: it paints, and the server is asked again.
 *
 * It holds what the person already saw and never a credential, in the app's
 * private files, and leaves with the session.
 */

/** Answers written by another version may have another shape, so they are left aside. */
const VERSION = process.env.EXPO_PUBLIC_APP_VERSION ?? 'development'
const FILE = 'postdot.queries'
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000
const MAX_LENGTH = 4_000_000
const WRITE_DELAY_MS = 1_500

function encode(_key: string, value: unknown): unknown {
    if (value instanceof Map) return { $map: [...value] }
    if (value instanceof Set) return { $set: [...value] }
    return value
}

function decode(_key: string, value: unknown): unknown {
    if (typeof value !== 'object' || value === null) return value
    if ('$map' in value && Array.isArray(value.$map)) return new Map(value.$map)
    if ('$set' in value && Array.isArray(value.$set)) return new Set(value.$set)
    return value
}

/** The newest answers first, as many as fit. */
export function writeQueries(entries: readonly StoredQuery[], owner: string): string {
    const kept: string[] = []
    let length = 0
    for (const entry of [...entries].sort((a, b) => b.storedAt - a.storedAt)) {
        const text = JSON.stringify(entry, encode)
        if (length + text.length > MAX_LENGTH) continue
        length += text.length
        kept.push(text)
    }
    return `{"version":${JSON.stringify(VERSION)},"owner":${JSON.stringify(owner)},"entries":[${kept.join(',')}]}`
}

/** What was written for this account by this version, or nothing at all. */
export function readQueries(raw: string | null, owner: string, now: number): StoredQuery[] {
    if (raw === null) return []
    try {
        const stored = JSON.parse(raw, decode) as {
            readonly version?: unknown
            readonly owner?: unknown
            readonly entries?: unknown
        }
        if (stored.version !== VERSION || stored.owner !== owner) return []
        if (!Array.isArray(stored.entries)) return []
        return (stored.entries as StoredQuery[]).filter(
            entry =>
                typeof entry.key === 'string' &&
                typeof entry.storedAt === 'number' &&
                now - entry.storedAt < MAX_AGE_MS
        )
    } catch {
        return []
    }
}

export function createCacheStore(cache: QueryCache, storage: KeyValueStorage) {
    let owner: string | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let unsubscribe: (() => void) | null = null

    async function flush(): Promise<void> {
        if (timer === null || owner === null) return
        clearTimeout(timer)
        timer = null
        await storage.setItem(FILE, writeQueries(cache.dump(), owner)).catch(() => undefined)
    }

    function stop(): void {
        if (timer !== null) clearTimeout(timer)
        timer = null
        unsubscribe?.()
        unsubscribe = null
        owner = null
    }

    return {
        /** Fills the cache with what this account saw last, then keeps the file up to date. */
        async start(account: string): Promise<void> {
            stop()
            owner = account
            const raw = await storage.getItem(FILE).catch(() => null)
            // Another account may have signed in while the file was read.
            if (owner !== account) return
            cache.restore(readQueries(raw, account, Date.now()))
            unsubscribe = cache.subscribe(() => {
                timer ??= setTimeout(() => void flush(), WRITE_DELAY_MS)
            })
        },
        flush,
        /** The session ended: nothing of it stays on the device. */
        async erase(): Promise<void> {
            stop()
            await storage.removeItem(FILE).catch(() => undefined)
        },
    }
}
