export type BrowserControlMode = 'assistant' | 'taken' | 'paused'
export type BrowserSecurityState = 'https' | 'http' | 'other'

export interface BrowserControlSnapshot {
    readonly state: BrowserControlMode
    readonly ownedByCaller: boolean
    readonly leaseTimeoutMs: number
    readonly leaseExpiresAt: number | null
    readonly pauseReason: string | null
    readonly busy: boolean
    readonly busyInOtherConversation: boolean
}

export interface BrowserFrameResponse {
    readonly image?: string
    readonly url?: string
    readonly origin?: string
    readonly security?: BrowserSecurityState
    readonly taken?: boolean
    readonly leaseToken?: string
    readonly control?: BrowserControlSnapshot
}

export interface OriginDisplay {
    readonly origin: string
    readonly security: BrowserSecurityState
}

const clientIdStorageKey = 'postdot.assistantBrowser.clientId'
const leaseTokenStoragePrefix = 'postdot.assistantBrowser.lease.'
let fallbackClientId: string | undefined

function randomIdentifier(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID()
    }
    return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

export function getBrowserTabClientId(
    storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined = typeof sessionStorage !==
    'undefined'
        ? sessionStorage
        : undefined
): string {
    if (storage) {
        try {
            const existing = storage.getItem(clientIdStorageKey)
            if (existing && /^[A-Za-z0-9_:-]{1,128}$/.test(existing)) return existing
            const created = randomIdentifier()
            storage.setItem(clientIdStorageKey, created)
            return created
        } catch {
            // Fall through to in-memory tab identifier if sessionStorage is unavailable.
        }
    }
    fallbackClientId ??= randomIdentifier()
    return fallbackClientId
}

export function getStoredLeaseToken(
    profile: string,
    storage: Pick<Storage, 'getItem'> | null | undefined = typeof sessionStorage !== 'undefined'
        ? sessionStorage
        : undefined
): string | undefined {
    if (!storage) return undefined
    try {
        const value = storage.getItem(`${leaseTokenStoragePrefix}${profile}`)
        return value && /^[a-f0-9]{16,128}$/.test(value) ? value : undefined
    } catch {
        return undefined
    }
}

export function setStoredLeaseToken(
    profile: string,
    token: string | undefined,
    storage: Pick<Storage, 'setItem' | 'removeItem'> | null | undefined = typeof sessionStorage !==
    'undefined'
        ? sessionStorage
        : undefined
): void {
    if (!storage) return
    try {
        const key = `${leaseTokenStoragePrefix}${profile}`
        if (token) storage.setItem(key, token)
        else storage.removeItem(key)
    } catch {
        // Ignore storage write errors in restricted browsing contexts.
    }
}

export function formatOriginDisplay(
    frame?: Pick<BrowserFrameResponse, 'origin' | 'url' | 'security'>
): OriginDisplay {
    if (frame?.origin && frame.security) {
        return { origin: frame.origin, security: frame.security }
    }
    const raw = frame?.origin ?? frame?.url
    if (!raw) {
        return { origin: 'about:blank', security: 'other' }
    }
    try {
        const parsed = new URL(raw)
        if (parsed.protocol === 'https:') {
            return { origin: parsed.origin, security: 'https' }
        }
        if (parsed.protocol === 'http:') {
            return { origin: parsed.origin, security: 'http' }
        }
        return {
            origin: parsed.origin && parsed.origin !== 'null' ? parsed.origin : raw,
            security: 'other',
        }
    } catch {
        return { origin: raw, security: 'other' }
    }
}

export function formatLeaseTimeoutMinutes(leaseTimeoutMs?: number): number {
    if (
        typeof leaseTimeoutMs !== 'number' ||
        !Number.isFinite(leaseTimeoutMs) ||
        leaseTimeoutMs <= 0
    ) {
        return 10
    }
    return Math.max(1, Math.round(leaseTimeoutMs / 60_000))
}

interface QueuedEntry<T> {
    readonly item: T
    readonly resolve: () => void
    readonly reject: (error: unknown) => void
}

export interface BrowserInputQueue<T> {
    enqueue(item: T): Promise<void>
    clear(): void
    pendingCount(): number
}

/**
 * Serializes Studio takeover inputs (keystrokes, clicks, paste, scroll, navigation)
 * in strict FIFO order so rapid interactions never arrive out of order.
 */
export function createBrowserInputQueue<T>(
    dispatch: (item: T) => Promise<void>,
    onError?: (error: unknown) => void
): BrowserInputQueue<T> {
    const queue: QueuedEntry<T>[] = []
    let active = false
    let generation = 0

    async function drain(runGeneration: number) {
        if (active) return
        active = true
        try {
            while (queue.length > 0 && generation === runGeneration) {
                const entry = queue.shift()
                if (!entry) break
                try {
                    await dispatch(entry.item)
                    entry.resolve()
                } catch (error) {
                    onError?.(error)
                    entry.reject(error)
                }
            }
        } finally {
            active = false
            if (queue.length > 0) {
                void drain(generation)
            }
        }
    }

    return {
        enqueue(item: T): Promise<void> {
            return new Promise<void>((resolve, reject) => {
                queue.push({ item, resolve, reject })
                void drain(generation)
            })
        },
        clear() {
            generation++
            while (queue.length > 0) {
                const entry = queue.shift()
                entry?.resolve()
            }
        },
        pendingCount() {
            return queue.length + (active ? 1 : 0)
        },
    }
}
