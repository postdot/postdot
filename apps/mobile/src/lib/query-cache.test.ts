import { describe, expect, it } from 'bun:test'

import {
    isQueryCanceled,
    QueryCache,
    QueryCanceledError,
    queryKeys,
    type QueryLoader,
} from './query-cache'

function testClock(start = 1_000) {
    let current = start
    return {
        now: () => current,
        advance: (ms: number) => {
            current += ms
        },
    }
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

/** A loader that settles only when the test says so, and rejects on abort. */
function gatedLoader<T>() {
    const gate = deferred<T>()
    let calls = 0
    const loader: QueryLoader<T> = signal => {
        calls += 1
        return new Promise<T>((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
            gate.promise.then(resolve, reject)
        })
    }
    return { loader, gate, calls: () => calls }
}

async function settle<T>(promise: Promise<T>) {
    try {
        return { ok: true as const, value: await promise }
    } catch (error) {
        return { ok: false as const, error }
    }
}

describe('QueryCache freshness', () => {
    it('answers a second read from cache inside the freshness window', async () => {
        const clock = testClock()
        const cache = new QueryCache({ now: clock.now, ttlMs: 1_000 })
        let calls = 0
        const loader = async () => {
            calls += 1
            return `answer-${calls}`
        }
        expect(await cache.load('queue', loader)).toBe('answer-1')
        expect(await cache.load('queue', loader)).toBe('answer-1')
        expect(calls).toBe(1)
        expect(cache.isFresh('queue')).toBe(true)
    })

    it('refetches once the freshness window expires', async () => {
        const clock = testClock()
        const cache = new QueryCache({ now: clock.now, ttlMs: 1_000 })
        let calls = 0
        const loader = async () => {
            calls += 1
            return calls
        }
        expect(await cache.load('queue', loader)).toBe(1)
        clock.advance(999)
        expect(await cache.load('queue', loader)).toBe(1)
        clock.advance(1)
        expect(await cache.load('queue', loader)).toBe(2)
        expect(calls).toBe(2)
        expect(cache.ageOf('queue')).toBe(0)
    })

    it('honours a forced read inside the window', async () => {
        const cache = new QueryCache({ now: testClock().now, ttlMs: 60_000 })
        let calls = 0
        const loader = async () => {
            calls += 1
            return calls
        }
        await cache.load('queue', loader)
        expect(await cache.load('queue', loader, { force: true })).toBe(2)
        expect(calls).toBe(2)
    })

    it('reports an absent key as cold', () => {
        const cache = new QueryCache()
        expect(cache.peek('queue')).toBeUndefined()
        expect(cache.has('queue')).toBe(false)
        expect(cache.ageOf('queue')).toBeNull()
        expect(cache.isFresh('queue')).toBe(false)
    })
})

describe('QueryCache deduplication', () => {
    it('shares one request between concurrent readers', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const gated = gatedLoader<string>()
        const first = cache.load('queue', gated.loader)
        const second = cache.load('queue', gated.loader)
        gated.gate.resolve('rows')
        expect(await first).toBe('rows')
        expect(await second).toBe('rows')
        expect(gated.calls()).toBe(1)
    })

    it('joins the running request even when a reader forces a refresh', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const gated = gatedLoader<string>()
        const first = cache.load('queue', gated.loader)
        const second = cache.load('queue', gated.loader, { force: true })
        gated.gate.resolve('rows')
        expect(await first).toBe('rows')
        expect(await second).toBe('rows')
        expect(gated.calls()).toBe(1)
    })

    it('does not cache a failure and retries on the next read', async () => {
        const cache = new QueryCache({ now: testClock().now, ttlMs: 60_000 })
        const failure = new Error('server down')
        let calls = 0
        const loader = async () => {
            calls += 1
            if (calls === 1) throw failure
            return 'recovered'
        }
        const first = await settle(cache.load('queue', loader))
        expect(first.ok).toBe(false)
        expect(cache.has('queue')).toBe(false)
        expect(await cache.load('queue', loader)).toBe('recovered')
        expect(calls).toBe(2)
    })
})

describe('QueryCache invalidation', () => {
    it('keeps an invalidated entry readable but marks it stale', async () => {
        const cache = new QueryCache({ now: testClock().now, ttlMs: 60_000 })
        let calls = 0
        const loader = async () => {
            calls += 1
            return calls
        }
        await cache.load(queryKeys.publications('p1'), loader)
        cache.invalidate(queryKeys.project('p1'))
        expect(cache.peek(queryKeys.publications('p1'))).toBe(1)
        expect(cache.isFresh(queryKeys.publications('p1'))).toBe(false)
        expect(await cache.load(queryKeys.publications('p1'), loader)).toBe(2)
        expect(calls).toBe(2)
    })

    it('notifies subscribers with the invalidated scope', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const seen: string[] = []
        const unsubscribe = cache.subscribe(prefix => seen.push(prefix))
        await cache.load(queryKeys.publications('p1'), async () => ['row'])
        cache.invalidate(queryKeys.project('p1'))
        // A load announces its own key so sibling readers repaint; an
        // invalidation announces the scope it marked stale.
        expect(seen).toEqual([queryKeys.publications('p1'), queryKeys.project('p1')])
        unsubscribe()
        cache.invalidate(queryKeys.project('p1'))
        expect(seen).toHaveLength(2)
    })

    it('stays quiet when nothing matches the scope', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const seen: string[] = []
        cache.subscribe(prefix => seen.push(prefix))
        await cache.load(queryKeys.publications('p1'), async () => ['row'])
        cache.invalidate(queryKeys.project('p2'))
        // The load announced its key; the unmatched invalidation adds nothing.
        expect(seen).toEqual([queryKeys.publications('p1')])
        expect(cache.isFresh(queryKeys.publications('p1'))).toBe(true)
    })

    it('cancels a running read for the invalidated scope', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const gated = gatedLoader<string>()
        const pending = cache.load(queryKeys.publications('p1'), gated.loader)
        cache.invalidate(queryKeys.project('p1'))
        const outcome = await settle(pending)
        expect(outcome.ok).toBe(false)
        if (!outcome.ok) expect(outcome.error).toBeInstanceOf(QueryCanceledError)
        expect(cache.has(queryKeys.publications('p1'))).toBe(false)
    })

    it('keeps a newly requested archive when an earlier read finishes late', async () => {
        const cache = new QueryCache()
        const key = queryKeys.projectArchive('p1')
        const gate = deferred<string>()
        const pending = settle(cache.load(key, () => gate.promise))
        cache.set(key, 'new archive')
        gate.resolve('previous archive')
        const outcome = await pending
        expect(cache.peek(key)).toBe('new archive')
        expect(outcome.ok).toBe(false)
        if (!outcome.ok) expect(outcome.error).toBeInstanceOf(QueryCanceledError)
    })

    it('stores a composed value and tells its readers', () => {
        const cache = new QueryCache({ now: testClock().now, ttlMs: 60_000 })
        const seen: string[] = []
        cache.subscribe(prefix => seen.push(prefix))
        cache.set(queryKeys.publications('p1'), ['first', 'second'])
        expect(cache.peek(queryKeys.publications('p1'))).toEqual(['first', 'second'])
        expect(cache.isFresh(queryKeys.publications('p1'))).toBe(true)
        expect(seen).toEqual([queryKeys.publications('p1')])
    })
})

describe('QueryCache scope clearing', () => {
    it('drops every entry and cancels running reads on clear', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const first = gatedLoader<string>()
        const second = gatedLoader<string>()
        const pendingFirst = cache.load(queryKeys.publications('p1'), first.loader)
        const pendingSecond = cache.load(queryKeys.approvalRequests('p1'), second.loader)
        await cache.load(queryKeys.channels('p1'), async () => ['channel'])

        cache.clear()

        expect(cache.has(queryKeys.channels('p1'))).toBe(false)
        const outcomeFirst = await settle(pendingFirst)
        const outcomeSecond = await settle(pendingSecond)
        expect(outcomeFirst.ok).toBe(false)
        expect(outcomeSecond.ok).toBe(false)
    })

    it('does not notify subscribers when it clears a scope', () => {
        const cache = new QueryCache({ now: testClock().now })
        const seen: string[] = []
        cache.subscribe(prefix => seen.push(prefix))
        cache.set(queryKeys.publications('p1'), ['row'])
        cache.clear()
        expect(seen).toEqual([queryKeys.publications('p1')])
    })

    it('never lets a late response from another project reach the new key', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const gate = deferred<string>()
        const pending = cache.load(queryKeys.publications('p1'), () => gate.promise)
        cache.clear()
        gate.resolve('p1 rows')
        const outcome = await settle(pending)
        expect(outcome.ok).toBe(false)
        expect(cache.peek(queryKeys.publications('p1'))).toBeUndefined()

        const second = await cache.load(queryKeys.publications('p2'), async () => ['p2 rows'])
        expect(second).toEqual(['p2 rows'])
        expect(cache.peek(queryKeys.publications('p1'))).toBeUndefined()
    })

    it('scopes every key by project and keeps them under one prefix', () => {
        expect(queryKeys.publications('p1')).not.toBe(queryKeys.publications('p2'))
        expect(queryKeys.publications('p1').startsWith(queryKeys.project('p1'))).toBe(true)
        expect(queryKeys.approvalRequests('p1').startsWith(queryKeys.project('p1'))).toBe(true)
        expect(queryKeys.calendar('p1', 0, 10).startsWith(queryKeys.project('p1'))).toBe(true)
        expect(queryKeys.channels('p1').startsWith(queryKeys.project('p1'))).toBe(true)
        expect(queryKeys.publications('p1').startsWith(queryKeys.project('p2'))).toBe(false)
    })
})

describe('QueryCache holders', () => {
    it('cancels a running read when the last holder releases the key', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const release = cache.retain('queue')
        const gated = gatedLoader<string>()
        const pending = cache.load('queue', gated.loader)
        release()
        const outcome = await settle(pending)
        expect(outcome.ok).toBe(false)
        expect(cache.has('queue')).toBe(false)
    })

    it('keeps the read alive while another holder remains', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const releaseFirst = cache.retain('queue')
        const releaseSecond = cache.retain('queue')
        const gated = gatedLoader<string>()
        const pending = cache.load('queue', gated.loader)
        releaseFirst()
        gated.gate.resolve('rows')
        expect(await pending).toBe('rows')
        releaseSecond()
        expect(cache.peek('queue')).toBe('rows')
    })

    it('treats a repeated release as harmless', () => {
        const cache = new QueryCache({ now: testClock().now })
        const release = cache.retain('queue')
        release()
        release()
        expect(cache.isFresh('queue')).toBe(false)
    })
})

describe('cancellation detection', () => {
    it('recognizes the cache error and a transport abort, not a timeout', () => {
        const aborted = new Error('aborted')
        aborted.name = 'AbortError'
        const timedOut = new Error('timed out')
        timedOut.name = 'TimeoutError'
        expect(isQueryCanceled(new QueryCanceledError('queue'))).toBe(true)
        expect(isQueryCanceled(aborted)).toBe(true)
        expect(isQueryCanceled(timedOut)).toBe(false)
        expect(isQueryCanceled(new Error('server down'))).toBe(false)
    })
})

describe('sibling subscribers', () => {
    it('sees the value a load stores, without a load loop', async () => {
        const cache = new QueryCache({ now: testClock().now })
        const key = queryKeys.approvalRequests('project-1')
        const seen: string[] = []
        let notifications = 0
        // The sibling (the tab badge) reads the fresh entry on notify, the
        // same revalidate a subscription runs. A fresh answer must not
        // start another load or another notification round.
        cache.subscribe(prefix => {
            if (prefix !== key) return
            notifications += 1
            const value = cache.peek<string[]>(key)
            if (value !== undefined) seen.push(value.join(','))
            void cache.load(key, async () => ['looped'])
        })
        let loads = 0
        const value = await cache.load(key, async () => {
            loads += 1
            return ['req-1', 'req-2']
        })
        expect(value).toEqual(['req-1', 'req-2'])
        expect(seen).toEqual(['req-1,req-2'])
        expect(loads).toBe(1)
        expect(notifications).toBe(1)
        expect(cache.peek(key)).toEqual(['req-1', 'req-2'])
    })
})
