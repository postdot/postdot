import { useCallback, useEffect, useRef, useState } from 'react'

import { isQueryCanceled, queryCache, type QueryLoader, type QueryLoadOptions } from './query-cache'

export interface CachedQuery<T> {
    /** The cached value: present immediately on a revisit, absent on a cold key. */
    readonly data: T | undefined
    /** The last real failure. A cancellation never lands here. */
    readonly error: unknown
    /** No value yet and a request is running. */
    readonly isLoading: boolean
    /** A value is on screen and the request behind it is running. */
    readonly isRefreshing: boolean
    /** Ignore the freshness window and ask the server again. */
    refresh(): Promise<boolean>
    /** Ask only when the cached answer is missing or stale. */
    revalidate(): Promise<boolean>
    /** Store a value the screen composed itself, such as the next list page. */
    mutate(next: T | ((current: T | undefined) => T)): void
}

interface QueryState<T> {
    readonly key: string | null
    readonly data: T | undefined
    readonly error: unknown
    readonly pending: boolean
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
    const runRef = useRef<{
        readonly refresh: () => Promise<boolean>
        readonly revalidate: () => Promise<boolean>
    } | null>(null)
    const [state, setState] = useState<QueryState<T>>(() => {
        if (key === null) return { key: null, data: undefined, error: null, pending: false }
        const cached = queryCache.peek<T>(key)
        const fresh = cached !== undefined && queryCache.isFresh(key, ttlMs)
        return { key, data: cached, error: null, pending: !fresh }
    })

    // Runs before the load effect below, so a reload after a render always
    // calls the current loader without making it a dependency of the read.
    useEffect(() => {
        loaderRef.current = loader
    })

    useEffect(() => {
        if (key === null) {
            runRef.current = null
            setState(previous =>
                previous.key === null
                    ? previous
                    : { key: null, data: undefined, error: null, pending: false }
            )
            return
        }
        const cacheKey = key
        const release = queryCache.retain(cacheKey)
        let active = true
        let generation = 0

        const run = async (force: boolean): Promise<boolean> => {
            const token = ++generation
            const cached = queryCache.peek<T>(cacheKey)
            // A fresh answer paints without a request, so it must not start a
            // refresh spinner either.
            if (!force && cached !== undefined && queryCache.isFresh(cacheKey, ttlMs)) {
                setState(previous =>
                    previous.key === cacheKey && previous.data === cached && !previous.pending
                        ? previous
                        : { key: cacheKey, data: cached, error: null, pending: false }
                )
                return true
            }
            setState(previous => ({
                key: cacheKey,
                data: previous.key === cacheKey ? previous.data : cached,
                error: null,
                pending: true,
            }))
            try {
                const value = await queryCache.load(cacheKey, signal => loaderRef.current(signal), {
                    ttlMs,
                    force,
                })
                if (!active || token !== generation) return false
                setState({ key: cacheKey, data: value, error: null, pending: false })
                return true
            } catch (caught) {
                if (!active || token !== generation) return false
                if (isQueryCanceled(caught)) {
                    setState(previous =>
                        previous.key === cacheKey ? { ...previous, pending: false } : previous
                    )
                    return false
                }
                setState(previous => ({
                    key: cacheKey,
                    data: previous.key === cacheKey ? previous.data : queryCache.peek<T>(cacheKey),
                    error: caught,
                    pending: false,
                }))
                return false
            }
        }

        runRef.current = {
            refresh: () => run(true),
            revalidate: () => run(false),
        }
        void run(false)

        const unsubscribe = queryCache.subscribe(prefix => {
            if (prefix !== '' && cacheKey.startsWith(prefix)) void run(false)
        })

        return () => {
            active = false
            runRef.current = null
            unsubscribe()
            release()
        }
    }, [key, ttlMs])

    const refresh = useCallback(() => runRef.current?.refresh() ?? Promise.resolve(false), [])
    const revalidate = useCallback(() => runRef.current?.revalidate() ?? Promise.resolve(false), [])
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
    const error = current === null ? null : current.error
    const isLoading = key !== null && data === undefined && (current === null || current.pending)
    const isRefreshing = data !== undefined && current !== null && current.pending

    return { data, error, isLoading, isRefreshing, refresh, revalidate, mutate }
}
