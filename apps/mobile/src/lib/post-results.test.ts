import { describe, expect, it } from 'bun:test'

import { curvePoints, postResults, postResultsState, type PostReading } from './post-results'

const reading = (metricName: string, fetchedAt: number, value: number | null) =>
    ({
        id: `${metricName}:${fetchedAt}`,
        unit: 'count',
        observedAt: null,
        postdotEntityId: 'one',
        metricName,
        fetchedAt,
        value,
        availability: value === null ? 'rate_limited' : 'measured',
    }) satisfies PostReading

describe('the numbers of a post', () => {
    it('offers to retry a failed read even when the viewer cannot collect new numbers', () => {
        const failed = new Error('offline')
        expect(postResultsState(false, [], failed)).toBe('retry')
        expect(postResultsState(true, [], failed)).toBe('retry')
        expect(postResultsState(false, [], null)).toBe('hidden')
        expect(postResultsState(false, [reading('likes', 10, 4)], failed)).toBe('results')
    })

    it('gives the newest measured value, and leaves out what nobody measured', () => {
        const { results, readAt } = postResults('mastodon', [
            reading('favourites_count', 30, null),
            reading('favourites_count', 20, 12),
            reading('favourites_count', 10, 4),
            reading('replies_count', 20, 0),
            reading('followers_count', 40, 900),
        ])
        expect(results.map(({ key, value }) => [key, value])).toEqual([
            ['favourites_count', 12],
            ['replies_count', 0],
        ])
        expect(results[0]?.readings).toEqual([
            { at: 10, value: 4 },
            { at: 20, value: 12 },
        ])
        expect(readAt).toBe(20)
    })

    it('has nothing to say of a network that shares no numbers', () => {
        expect(postResults('telegram', [reading('views', 1, 3)])).toEqual({
            results: [],
            readAt: null,
        })
    })
})

describe('the curve', () => {
    it('follows true time and begins at zero', () => {
        const points = curvePoints(
            [
                { at: 0, value: 0 },
                { at: 10, value: 5 },
                { at: 100, value: 10 },
            ],
            200,
            50
        )
        expect(points).toEqual([
            { x: 0, y: 50 },
            { x: 20, y: 25 },
            { x: 200, y: 0 },
        ])
    })

    it('stands on the right with a single reading, and survives zeros', () => {
        expect(curvePoints([{ at: 5, value: 0 }], 100, 40)).toEqual([{ x: 100, y: 40 }])
        expect(curvePoints([], 100, 40)).toEqual([])
    })
})
