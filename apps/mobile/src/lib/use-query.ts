import { useCallback, useEffect, useRef, useState } from 'react'

import {
    isQueryCanceled,
    queryCache,
    type QueryInvalidationListener,
    type QueryLoader,
    type QueryLoadOptions,
} from './query-cache'
import { reachability } from './reachability'

export interface CachedQuery<T> {
    /** The cached value: present immediately on a revisit, absent on a cold key. */
    readonly data: T | undefined
    /** The last real failure. A cancellation never lands here. */
    readonly error: unknown
    /** No value yet and a request is running. */
    readonly isLoading: boolean
    /**
     * The person asked for news and they are on their way. What the app reads by itself, on
     * opening a screen or coming back to it, says nothing: the page is there to be used.
     */
    readonly isRefreshing: boolean
    /** Ignore the freshness window and ask the server again. */
    refresh(): Promise<boolean>
    /** Ask only when the cached answer is missing or stale. */
    revalidate(): Promise<boolean>
    /** Store a value the screen composed itself, such as the next list page. */
    mutate(next: T | ((current: T | undefined) => T)): void
}

export interface QueryState<T> {
    readonly key: string | null
    readonly data: T | undefined
    readonly error: unknown
    readonly pending: boolean
}

/**
 * The cache surface a subscription needs. The app passes the shared cache;
 * tests pass a recording or scripted one.
 */
export interface QuerySubscriptionCache {
    peek<T>(key: string): T | undefined
    isFresh(key: string, ttlMs?: number): boolean
    load<T>(key: string, loader: QueryLoader<T>, options?: QueryLoadOptions): Promise<T>
    retain(key: string): () => void
    subscribe(listener: QueryInvalidationListener): () => void
}

export interface QuerySubscriptionOptions<T> {
    readonly key: string
    /** Read lazily, so a screen can hand over its current loader every render. */
    readonly loader: () => QueryLoader<T>
    readonly ttlMs?: number | undefined
    readonly cache?: QuerySubscriptionCache
    readonly onChange: (state: QueryState<T>) => void
}

/**
 * Owns one cache key for as long as a screen shows it.
 *
 * It runs reads with a generation guard, so a response that started before a
 * newer read or before the key was left never paints. It revalidates when the
 * key is invalidated, and it gives the key back last, after it stopped
 * listening.
 *
 * It holds no React state, which is why the guards below are unit tested
 * directly in `use-query.test.ts`.
 */
export class QuerySubscription<T> {
    private readonly key: string
    private readonly loader: () => QueryLoader<T>
    private readonly ttlMs: number | undefined
    private readonly cache: QuerySubscriptionCache
    private readonly onChange: (state: QueryState<T>) => void
    private data: T | undefined
    private last: QueryState<T>
    private release: (() => void) | null = null
    private unsubscribe: (() => void) | null = null
    private generation = 0
    private active = false
    private latest: Promise<boolean> = Promise.resolve(false)

    constructor(options: QuerySubscriptionOptions<T>) {
        this.key = options.key
        this.loader = options.loader
        this.ttlMs = options.ttlMs
        this.cache = options.cache ?? queryCache
        this.onChange = options.onChange
        this.data = this.cache.peek<T>(this.key)
        const fresh = this.data !== undefined && this.cache.isFresh(this.key, this.ttlMs)
        this.last = { key: this.key, data: this.data, error: null, pending: !fresh }
    }

    start(): void {
        if (this.active) return
        this.active = true
        this.release = this.cache.retain(this.key)
        this.unsubscribe = this.cache.subscribe(prefix => {
            if (prefix !== '' && this.key.startsWith(prefix)) void this.revalidate()
        })
        void this.revalidate()
    }

    /**
     * Stop owning the key. The listener goes first: releasing the key aborts
     * the running read, and a listener that outlived its screen would start
     * another one for nobody.
     */
    dispose(): void {
        if (!this.active) return
        this.active = false
        this.generation += 1
        this.unsubscribe?.()
        this.unsubscribe = null
        this.release?.()
        this.release = null
    }

    /** Ignore the freshness window and ask the server again. */
    refresh(): Promise<boolean> {
        return this.run(true)
    }

    /** Ask only when the cached answer is missing or stale. */
    revalidate(): Promise<boolean> {
        return this.run(false)
    }

    private run(force: boolean): Promise<boolean> {
        this.latest = this.read(force)
        return this.latest
    }

    /**
     * A read passed by a newer one did not fail: it answers what the newer one
     * finds, so an action never says the list is stale when it is being read.
     */
    private passed(): Promise<boolean> | false {
        return this.active && this.latest
    }

    private async read(force: boolean): Promise<boolean> {
        if (!this.active) return false
        const token = ++this.generation
        const cached = this.snapshot()
        // A fresh answer paints without a request, so it must not start a
        // refresh spinner either.
        if (!force && cached !== undefined && this.cache.isFresh(this.key, this.ttlMs)) {
            this.emit({ key: this.key, data: cached, error: null, pending: false })
            return true
        }
        this.emit({ key: this.key, data: this.data, error: null, pending: true })
        try {
            const value = await this.cache.load(this.key, signal => this.loader()(signal), {
                ttlMs: this.ttlMs,
                force,
            })
            if (!this.active || token !== this.generation) return this.passed()
            this.data = value
            this.emit({ key: this.key, data: value, error: null, pending: false })
            return true
        } catch (caught) {
            if (!this.active || token !== this.generation) return this.passed()
            this.snapshot()
            if (isQueryCanceled(caught)) {
                // The cache stopped this read because the key moved or the
                // screen left. Keep what the person already sees.
                this.emit({ key: this.key, data: this.data, error: null, pending: false })
                return false
            }
            this.emit({ key: this.key, data: this.data, error: caught, pending: false })
            return false
        }
    }

    /** Keep the newest cache value in hand, so a cancellation keeps it on screen. */
    private snapshot(): T | undefined {
        const cached = this.cache.peek<T>(this.key)
        if (cached !== undefined) this.data = cached
        return this.data
    }

    private emit(next: QueryState<T>): void {
        const previous = this.last
        if (
            previous.key === next.key &&
            previous.data === next.data &&
            previous.error === next.error &&
            previous.pending === next.pending
        ) {
            return
        }
        this.last = next
        this.onChange(next)
    }
}

/**
 * Read one key through the shared cache.
 *
 * A fresh answer paints without a request; a stale one paints immediately and
 * revalidates in the background. The key scopes everything: when it changes,
 * the previous data leaves the screen at once, the running request is released,
 * and a response for the old key is dropped instead of painting the new one.
 */
export function useCachedQuery<T>(
    key: string | null,
    loader: QueryLoader<T>,
    options: QueryLoadOptions = {}
): CachedQuery<T> {
    const ttlMs = options.ttlMs
    const loaderRef = useRef(loader)
    const subscriptionRef = useRef<QuerySubscription<T> | null>(null)
    const [state, setState] = useState<QueryState<T>>(() => {
        if (key === null) return { key: null, data: undefined, error: null, pending: false }
        const cached = queryCache.peek<T>(key)
        const fresh = cached !== undefined && queryCache.isFresh(key, ttlMs)
        return { key, data: cached, error: null, pending: !fresh }
    })

    // Runs before the subscription effect below, so a reload after a render
    // always calls the current loader without making it a dependency.
    useEffect(() => {
        loaderRef.current = loader
    })

    useEffect(() => {
        if (key === null) {
            subscriptionRef.current = null
            setState(previous =>
                previous.key === null
                    ? previous
                    : { key: null, data: undefined, error: null, pending: false }
            )
            return
        }
        const subscription = new QuerySubscription<T>({
            key,
            loader: () => loaderRef.current,
            ttlMs,
            onChange: next => setState(next),
        })
        subscriptionRef.current = subscription
        subscription.start()
        return () => {
            if (subscriptionRef.current === subscription) subscriptionRef.current = null
            subscription.dispose()
        }
    }, [key, ttlMs])

    const [pulls, setPulls] = useState(0)
    const refresh = useCallback(async () => {
        setPulls(count => count + 1)
        try {
            return (await subscriptionRef.current?.refresh()) ?? false
        } finally {
            setPulls(count => count - 1)
        }
    }, [])
    const revalidate = useCallback(
        () => subscriptionRef.current?.revalidate() ?? Promise.resolve(false),
        []
    )
    const mutate = useCallback(
        (next: T | ((current: T | undefined) => T)) => {
            if (key === null) return
            const previous = queryCache.peek<T>(key)
            const value =
                typeof next === 'function'
                    ? (next as (current: T | undefined) => T)(previous)
                    : next
            queryCache.set(key, value)
            setState(state => (state.key === key ? { ...state, data: value, error: null } : state))
        },
        [key]
    )

    // A key that changed since the last render reads the new key's cache here,
    // so a revisit paints in the first frame instead of after an effect.
    const current = state.key === key ? state : null
    const data =
        current !== null ? current.data : key === null ? undefined : queryCache.peek<T>(key)
    // Without a network the banner says it once for the whole app: a screen that still has
    // something to show does not say it again.
    const explained = data !== undefined && reachability.isUnreachable()
    const error = current === null || explained ? null : current.error
    const isLoading = key !== null && data === undefined && (current === null || current.pending)
    const isRefreshing = data !== undefined && pulls > 0

    return { data, error, isLoading, isRefreshing, refresh, revalidate, mutate }
}
