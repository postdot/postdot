import { describe, expect, test } from 'bun:test'

import { createCacheStore, readQueries, writeQueries } from './cache-store'
import { QueryCache } from './query-cache'
import type { KeyValueStorage } from './storage'

function memoryStorage(): KeyValueStorage & { readonly files: Map<string, string> } {
    const files = new Map<string, string>()
    return {
        files,
        getItem: async key => files.get(key) ?? null,
        setItem: async (key, value) => void files.set(key, value),
        removeItem: async key => void files.delete(key),
    }
}

describe('answers kept between two launches', () => {
    test('the next launch paints them, then asks the server again', async () => {
        const storage = memoryStorage()
        const before = new QueryCache()
        const store = createCacheStore(before, storage)
        await store.start('ana')
        before.set('project:p:catalog', { limits: new Map([['x', 280]]), late: new Set(['x']) })
        await store.flush()

        const after = new QueryCache()
        await createCacheStore(after, storage).start('ana')
        expect(after.peek<unknown>('project:p:catalog')).toEqual({
            limits: new Map([['x', 280]]),
            late: new Set(['x']),
        })
        expect(after.isFresh('project:p:catalog')).toBe(false)
    })

    test('another account sees nothing of them, and signing out erases them', async () => {
        const storage = memoryStorage()
        const cache = new QueryCache()
        const store = createCacheStore(cache, storage)
        await store.start('ana')
        cache.set('project:p:publications', ['secret plan'])
        await store.flush()

        const other = new QueryCache()
        await createCacheStore(other, storage).start('bob')
        expect(other.has('project:p:publications')).toBe(false)

        cache.set('project:p:publications', ['later'])
        await store.erase()
        await store.flush()
        expect(storage.files.size).toBe(0)
    })

    test('a damaged file, an old answer and one too large are left aside', () => {
        expect(readQueries('{"version', 'ana', 0)).toEqual([])
        const month = 30 * 24 * 60 * 60 * 1000
        const raw = writeQueries(
            [
                { key: 'old', value: 1, storedAt: 0 },
                { key: 'huge', value: 'x'.repeat(5_000_000), storedAt: month + 1 },
                { key: 'new', value: 2, storedAt: month },
            ],
            'ana'
        )
        expect(readQueries(raw, 'ana', month + 2).map(({ key }) => key)).toEqual(['new'])
    })
})
