import { expect, test } from 'bun:test'

import { readLinkedInAnalytics } from './analytics'
import { sendLinkedInReply } from './comments'

test('selects the LinkedIn entity finder for member UGC analytics', async () => {
    const result = await readLinkedInAnalytics(
        { postId: 'urn:li:ugcPost:123', token: 'fixture' },
        async input => {
            const url = new URL(String(input))
            expect(url.pathname).toBe('/rest/memberCreatorPostAnalytics')
            expect(url.searchParams.get('entity')).toBe('(ugc:urn:li:ugcPost:123)')
            expect(url.searchParams.get('aggregation')).toBe('TOTAL')
            return Response.json({ elements: [{ count: 15 }] })
        }
    )
    expect(result.metrics).toMatchObject({ impressionCount: 15, commentCount: 15 })
})

test('sends the LinkedIn nested parent and keeps a lost acknowledgement ambiguous', async () => {
    const parent = 'urn:li:comment:(urn:li:activity:123,456)'
    const result = await sendLinkedInReply(
        {
            actor: 'urn:li:organization:1',
            root: 'urn:li:share:123',
            parent,
            text: 'Reply',
            token: 'fixture',
            signal: AbortSignal.timeout(1_000),
        },
        async (input, init) => {
            // Rest.li 2.0 path keys escape the comment URN's parentheses as well.
            expect(new URL(String(input)).pathname).not.toMatch(/[(),:]/)
            expect(decodeURIComponent(new URL(String(input)).pathname)).toBe(
                `/rest/socialActions/${parent}/comments`
            )
            expect(JSON.parse(String(init?.body))).toEqual({
                actor: 'urn:li:organization:1',
                object: 'urn:li:share:123',
                parentComment: parent,
                message: { text: 'Reply' },
            })
            throw new Error('Connection reset after send')
        }
    )
    expect(result.type).toBe('ambiguous')
})

test('reads total followers and the latest reported day of organization follower gains', async () => {
    const at = Date.UTC(2026, 11, 4)
    const start = Date.UTC(2026, 11, 2)
    const end = Date.UTC(2026, 11, 3)
    const result = await readLinkedInAnalytics(
        { organizationId: '123', token: 'fixture', at },
        async input => {
            const url = new URL(String(input))
            if (url.pathname.startsWith('/rest/networkSizes/'))
                return Response.json({ firstDegreeSize: 41 })
            expect(url.pathname).toBe('/rest/organizationalEntityFollowerStatistics')
            expect(url.searchParams.get('timeIntervals')).toBe(
                `(timeRange:(start:${start},end:${end}),timeGranularityType:DAY)`
            )
            return Response.json({
                elements: [
                    {
                        timeRange: { start, end },
                        followerGains: { paidFollowerGain: 0, organicFollowerGain: 3 },
                    },
                ],
            })
        }
    )
    expect(result.metrics).toEqual({
        followersCount: 41,
        paidFollowerGain: 0,
        organicFollowerGain: 3,
    })
})

test('keeps reported member counts when other metrics time out or return incomplete JSON', async () => {
    const result = await readLinkedInAnalytics({ token: 'fixture' }, async input => {
        switch (new URL(String(input)).searchParams.get('queryType')) {
            case 'IMPRESSION':
                return Response.json({ elements: [{ count: 18 }] })
            case 'COMMENT':
                return Response.json({ elements: [{ count: 0 }] })
            case 'REACTION':
                throw new DOMException('Timed out', 'TimeoutError')
            default:
                return new Response('{')
        }
    })
    expect(result.metrics).toMatchObject({ impressionCount: 18, commentCount: 0 })
    expect(result.metrics?.likeCount).toBeUndefined()
    expect(result.metrics?.clickCount).toBeUndefined()
})

test('keeps the follower total when the daily statistics are malformed', async () => {
    const result = await readLinkedInAnalytics(
        { organizationId: '123', token: 'fixture' },
        async input =>
            new URL(String(input)).pathname.startsWith('/rest/networkSizes/')
                ? Response.json({ firstDegreeSize: 41 })
                : Response.json({ elements: {} })
    )
    expect(result.metrics).toEqual({ followersCount: 41 })
})
