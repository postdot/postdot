import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import { api } from '@/lib/api'

import { loadCalendarPublications, sliceRange } from './load-calendar-publications'

const range = { from: 1_000, to: 7_003 }
const spies: { mockRestore(): void }[] = []
afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore()
})

/** Answers like the server: half-open range, date order, a cursor while more remains. */
function serve(count: number, pageSize: number) {
    const all = Array.from({ length: count }, (_, index) => ({
        id: `p${index}`,
        scheduledAt: range.from + Math.floor(((range.to - range.from) * index) / count),
    }))
    const spy = spyOn(api, 'listPublications').mockImplementation((async (
        _project: string,
        options: { from: number; to: number; cursor?: string }
    ) => {
        const start = Number(options.cursor ?? 0)
        const inside = all.filter(
            item => item.scheduledAt >= options.from && item.scheduledAt < options.to
        )
        return {
            publications: inside.slice(start, start + pageSize),
            nextCursor: inside.length > start + pageSize ? String(start + pageSize) : null,
        }
    }) as never)
    spies.push(spy)
    return { all, spy }
}

describe('calendar window', () => {
    test('reads a quiet window in one request', async () => {
        const { spy } = serve(8, 10)
        expect(await loadCalendarPublications('p', range)).toHaveLength(8)
        expect(spy).toHaveBeenCalledTimes(1)
    })

    test('reads a busy window whole, each publication once and in order', async () => {
        const { all } = serve(237, 10)
        const loaded = await loadCalendarPublications('p', range)
        expect(loaded.map(item => item.id)).toEqual(all.map(item => item.id))
    })

    test('cuts a range into touching parts', () => {
        const parts = sliceRange(range, 6)
        expect(parts[0]!.from).toBe(range.from)
        expect(parts.at(-1)!.to).toBe(range.to)
        for (const [index, part] of parts.slice(1).entries())
            expect(part.from).toBe(parts[index]!.to)
    })
})
