import { describe, expect, it } from 'bun:test'

import { QueryCache, queryKeys, type QueryLoader, type QueryLoadOptions } from './query-cache'
import { QuerySubscription, type QueryState, type QuerySubscriptionCache } from './use-query'

/** Let the settled promises and their `.then` chains run. */
function flush() {
    return new Promise<void>(resolve => setTimeout(resolve, 0))
}

function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise
        reject = rejectPromise
    })
    return { promise, resolve, reject }
}

/**
 * A cache whose reads settle only when the test says so, so two reads of one
 * key can finish out of order.
 */
function scriptedCache() {
    const loads: Array<{
        readonly key: string
        readonly resolve: (value: unknown) => void
        readonly reject: (error: unknown) => void
    }> = []
    const cache: QuerySubscriptionCache = {
        peek: <T>(_key: string) => undefined as T | undefined,
        isFresh: () => false,
        load: <T>(key: string) =>
            new Promise<T>((resolve, reject) => {
                loads.push({ key, resolve: value => resolve(value as T), reject })
            }),
        retain: () => () => {},
        subscribe: () => () => {},
    }
    return { cache, loads }
}

/** Forward every cache call but keep invalidation from starting another read. */
function withoutNotifications(cache: QuerySubscriptionCache): QuerySubscriptionCache {
    return {
        peek: <T>(key: string) => cache.peek<T>(key),
        isFresh: (key, ttlMs) => cache.isFresh(key, ttlMs),
        load: <T>(key: string, loader: QueryLoader<T>, options?: QueryLoadOptions) =>
            cache.load(key, loader, options),
        retain: key => cache.retain(key),
        subscribe: () => () => {},
    }
}

describe('QuerySubscription generations', () => {
    it('drops a response that a newer read already replaced', async () => {
        const { cache, loads } = scriptedCache()
        const seen: QueryState<string>[] = []
        const subscription = new QuerySubscription<string>({
            key: queryKeys.publications('p1'),
            loader: () => async () => 'loader',
            cache,
            onChange: state => seen.push(state),
        })

        subscription.start()
        const second = subscription.refresh()
        expect(loads).toHaveLength(2)

        loads[1]!.resolve('newer')
        expect(await second).toBe(true)
        loads[0]!.resolve('older')
        await flush()

        expect(seen.map(state => state.data).filter(data => data !== undefined)).toEqual(['newer'])
        expect(seen[seen.length - 1]?.pending).toBe(false)
    })

    it('answers a refresh with what the newer read behind it finds', async () => {
        const { cache, loads } = scriptedCache()
        const subscription = new QuerySubscription<string>({
            key: queryKeys.publications('p1'),
            loader: () => async () => 'loader',
            cache,
            onChange: () => {},
        })
        subscription.start()
        const afterAction = subscription.refresh()
        // A change heard live asks again before the first answer is in.
        const live = subscription.refresh()
        loads[1]!.resolve('older')
        loads[2]!.resolve('newer')
        expect(await afterAction).toBe(true)
        expect(await live).toBe(true)
    })

    it('keeps the previous key out of the next key when it answers late', async () => {
        const cache = new QueryCache({ now: () => 0, ttlMs: 1_000 })
        const gate = deferred<string>()
        const firstSeen: QueryState<string>[] = []
        const first = new QuerySubscription<string>({
            key: queryKeys.publications('p1'),
            loader: () => () => gate.promise,
            cache,
            onChange: state => firstSeen.push(state),
        })
        first.start()
        first.dispose()

        const nextSeen: QueryState<string>[] = []
        const second = new QuerySubscription<string>({
            key: queryKeys.publications('p2'),
            loader: () => async () => 'p2 rows',
            cache,
            onChange: state => nextSeen.push(state),
        })
        second.start()

        gate.resolve('p1 rows')
        await flush()

        expect(firstSeen.filter(state => state.data !== undefined)).toEqual([])
        expect(nextSeen.some(state => state.data === 'p1 rows')).toBe(false)
        expect(nextSeen[nextSeen.length - 1]?.data).toBe('p2 rows')
    })
})

describe('QuerySubscription cleanup', () => {
    it('stops listening before it releases the key', async () => {
        const order: string[] = []
        const inner = new QueryCache({ now: () => 0 })
        const cache: QuerySubscriptionCache = {
            peek: <T>(key: string) => inner.peek<T>(key),
            isFresh: (key, ttlMs) => inner.isFresh(key, ttlMs),
            load: <T>(key: string, loader: QueryLoader<T>, options?: QueryLoadOptions) =>
                inner.load(key, loader, options),
            retain: key => {
                order.push('retain')
                const release = inner.retain(key)
                return () => {
                    order.push('release')
                    release()
                }
            },
            subscribe: listener => {
                order.push('subscribe')
                const unsubscribe = inner.subscribe(listener)
                return () => {
                    order.push('unsubscribe')
                    unsubscribe()
                }
            },
        }
        const subscription = new QuerySubscription<string>({
            key: queryKeys.publications('p1'),
            loader: () => async () => 'rows',
            cache,
            onChange: () => {},
        })

        subscription.start()
        await flush()
        subscription.dispose()

        expect(order.slice(0, 2)).toEqual(['retain', 'subscribe'])
        expect(order.slice(-2)).toEqual(['unsubscribe', 'release'])
    })

    it('stays silent after it is disposed', async () => {
        const cache = new QueryCache({ now: () => 0, ttlMs: 1_000 })
        const gate = deferred<string>()
        let changes = 0
        const subscription = new QuerySubscription<string>({
            key: queryKeys.publications('p1'),
            loader: () => () => gate.promise,
            cache,
            onChange: () => {
                changes += 1
            },
        })
        subscription.start()
        const before = changes
        subscription.dispose()
        gate.resolve('late rows')
        await flush()

        expect(changes).toBe(before)
        expect(await subscription.refresh()).toBe(false)
    })
})

describe('QuerySubscription outcomes', () => {
    it('keeps the value on screen when an invalidation cancels the read', async () => {
        const cache = new QueryCache({ now: () => 0, ttlMs: 1_000 })
        let calls = 0
        const loader: QueryLoader<string> = signal => {
            calls += 1
            if (calls === 1) return Promise.resolve('rows')
            return new Promise<string>((_resolve, reject) => {
                signal.addEventListener('abort', () => {
                    const error = new Error('aborted')
                    error.name = 'AbortError'
                    reject(error)
                })
            })
        }
        const seen: QueryState<string>[] = []
        const subscription = new QuerySubscription<string>({
            key: queryKeys.publications('p1'),
            loader: () => loader,
            cache: withoutNotifications(cache),
            onChange: state => seen.push(state),
        })

        subscription.start()
        await flush()
        const refreshing = subscription.refresh()
        cache.invalidate(queryKeys.project('p1'))
        expect(await refreshing).toBe(false)

        const last = seen[seen.length - 1]!
        expect(last.data).toBe('rows')
        expect(last.error).toBeNull()
        expect(last.pending).toBe(false)
    })

    it('surfaces a real failure while keeping the value on screen', async () => {
        const cache = new QueryCache({ now: () => 0, ttlMs: 1_000 })
        let calls = 0
        const failure = new Error('server down')
        const loader: QueryLoader<string> = async () => {
            calls += 1
            if (calls === 1) return 'rows'
            throw failure
        }
        const seen: QueryState<string>[] = []
        const subscription = new QuerySubscription<string>({
            key: queryKeys.publications('p1'),
            loader: () => loader,
            cache: withoutNotifications(cache),
            onChange: state => seen.push(state),
        })

        subscription.start()
        await flush()
        expect(await subscription.refresh()).toBe(false)

        const last = seen[seen.length - 1]!
        expect(last.data).toBe('rows')
        expect(last.error).toBe(failure)
        expect(last.pending).toBe(false)
    })

    it('paints a fresh cache hit without a request or a repaint', async () => {
        const cache = new QueryCache({ now: () => 0, ttlMs: 1_000 })
        cache.set(queryKeys.publications('p1'), 'rows')
        let changes = 0
        let loads = 0
        const subscription = new QuerySubscription<string>({
            key: queryKeys.publications('p1'),
            loader: () => async () => {
                loads += 1
                return 'fetched'
            },
            cache,
            onChange: () => {
                changes += 1
            },
        })

        subscription.start()
        await flush()

        expect(loads).toBe(0)
        expect(changes).toBe(0)
    })
})
