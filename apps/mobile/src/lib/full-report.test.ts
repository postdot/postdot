import { describe, expect, it } from 'bun:test'

import {
    createPostdotClient,
    exportProjectPerformanceCsv,
    type PublicationSummary,
} from '@postdot/client'

import { publicationsByProvider, readingRefusal, reportPosts } from './full-report'
import type { PostReading } from './post-results'

const publication = (id: string, postId: string, channelId: string) =>
    ({ id, postId, channelId }) as PublicationSummary

const reading = (metricName: string, availability: string, fetchedAt: number): PostReading => ({
    id: `${metricName}-${fetchedAt}`,
    metricName,
    postdotEntityId: 'one',
    availability,
    value: availability === 'measured' ? 1 : null,
    unit: 'count',
    observedAt: null,
    fetchedAt,
})

describe('the full report', () => {
    const list = [
        publication('a', 'first', 'x'),
        publication('b', 'second', 'x'),
        publication('c', 'first', 'blog'),
        publication('d', 'first', 'note'),
    ]

    it('gathers the channels of a post, and leaves the posts in their order', () => {
        expect(
            reportPosts(list).map(({ postId, publications }) => [
                postId,
                publications.map(({ id }) => id),
            ])
        ).toEqual([
            ['first', ['a', 'c', 'd']],
            ['second', ['b']],
        ])
    })

    it('asks each network for its posts, and nobody for the others', () => {
        const providers: Record<string, string> = { x: 'x', blog: 'devto' }
        expect([...publicationsByProvider(list, id => providers[id] ?? null)]).toEqual([
            ['x', ['a', 'b']],
            ['devto', ['c']],
        ])
    })

    it('says why the last look failed, not an older one', () => {
        expect(readingRefusal('x', [])).toBeNull()
        expect(
            readingRefusal('x', [
                reading('likes', 'rate_limited', 1),
                reading('likes', 'measured', 2),
            ])
        ).toBeNull()
        expect(
            readingRefusal('x', [
                reading('likes', 'measured', 1),
                reading('likes', 'rate_limited', 2),
            ])
        ).toBe('performance_status_rate_limited')
        // A paid read that is off says what to turn on.
        expect(readingRefusal('x', [reading('likes', 'disabled', 1)])).toBe(
            'performance_x_metered_reads_required'
        )
    })
})

it('stops a full report download when the person cancels the export', async () => {
    const controller = new AbortController()
    const client = createPostdotClient('https://example.test', {
        fetcher: async (_input, init) => {
            controller.abort()
            if (init?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
            return new Response('metric,value', { headers: { 'content-type': 'text/csv' } })
        },
    })
    const result = await exportProjectPerformanceCsv(client, 'project', {}, controller.signal)
    expect(result.data).toBeNull()
    expect(result.error).toMatchObject({ value: { name: 'AbortError' } })
})
