import { expect, test } from 'bun:test'

import {
    createInstagramAnalyticsReader,
    hasInstagramInsightsPermission,
    INSTAGRAM_ANALYTICS_GRAPH_VERSION,
    INSTAGRAM_DEPRECATED_METRICS_BY_VERSION,
    instagramAccountMetricNames,
    instagramMediaMetricNames,
} from './analytics'
import {
    INSTAGRAM_DIRECT_INSIGHTS_PERMISSION,
    INSTAGRAM_GRAPH_ORIGIN,
    INSTAGRAM_GRAPH_VERSION,
    INSTAGRAM_UNIFIED_INSIGHTS_PERMISSION,
} from './publisher'
import { instagramFacebookGraphOrigin } from './removal'

test('pins Instagram metrics to INSTAGRAM_GRAPH_VERSION and checks login-mode permissions', () => {
    expect(INSTAGRAM_ANALYTICS_GRAPH_VERSION).toBe(INSTAGRAM_GRAPH_VERSION)
    expect(INSTAGRAM_DEPRECATED_METRICS_BY_VERSION[INSTAGRAM_GRAPH_VERSION]).toContain(
        'impressions'
    )
    expect(instagramMediaMetricNames).not.toContain('impressions')
    expect(instagramMediaMetricNames).not.toContain('plays')

    expect(
        hasInstagramInsightsPermission(['instagram_business_basic'], INSTAGRAM_GRAPH_ORIGIN)
    ).toBe(false)
    expect(
        hasInstagramInsightsPermission(
            ['instagram_business_basic', INSTAGRAM_DIRECT_INSIGHTS_PERMISSION],
            INSTAGRAM_GRAPH_ORIGIN
        )
    ).toBe(true)
    expect(hasInstagramInsightsPermission(['instagram_basic'], instagramFacebookGraphOrigin)).toBe(
        false
    )
    expect(
        hasInstagramInsightsPermission(
            ['instagram_basic', INSTAGRAM_UNIFIED_INSIGHTS_PERMISSION],
            instagramFacebookGraphOrigin
        )
    ).toBe(true)
})

test('reads Instagram feed, carousel, and reel media insights on Direct and Unified Graph hosts', async () => {
    const requests: URL[] = []
    const reader = createInstagramAnalyticsReader({
        fetcher: async input => {
            const url = new URL(String(input))
            requests.push(url)
            if (!url.pathname.endsWith('/insights')) {
                return Response.json({
                    id: '1789001',
                    media_type: 'CAROUSEL_ALBUM',
                    media_product_type: 'FEED',
                })
            }
            return Response.json({
                data: [
                    { name: 'views', period: 'lifetime', values: [{ value: 420 }] },
                    { name: 'reach', period: 'lifetime', values: [{ value: 310 }] },
                    { name: 'likes', period: 'lifetime', values: [{ value: 45 }] },
                    { name: 'comments', period: 'lifetime', values: [{ value: 6 }] },
                    { name: 'shares', period: 'lifetime', values: [{ value: 3 }] },
                    { name: 'saved', period: 'lifetime', values: [{ value: 9 }] },
                    { name: 'total_interactions', period: 'lifetime', values: [{ value: 63 }] },
                ],
            })
        },
    })

    const read = await reader.getMediaInsights({
        accessToken: 'ig-token',
        mediaId: '1789001',
        graphOrigin: INSTAGRAM_GRAPH_ORIGIN,
    })
    expect(requests).toHaveLength(2)
    expect(requests[0]!.origin).toBe(INSTAGRAM_GRAPH_ORIGIN)
    expect(requests[0]!.pathname).toBe(`/${INSTAGRAM_GRAPH_VERSION}/1789001`)
    expect(requests[1]!.pathname).toBe(`/${INSTAGRAM_GRAPH_VERSION}/1789001/insights`)
    expect(read.kind).toBe('available')
    if (read.kind !== 'available') throw new Error('Expected available media insights')
    expect(read.mediaProductType).toBe('CAROUSEL_ALBUM')
    expect(read.metrics.views.value).toBe(420)
    expect(read.metrics.total_interactions.value).toBe(63)
})

test('handles Instagram Story media type differences and low-viewer threshold cleanly', async () => {
    const requestedMetrics: string[] = []
    const reader = createInstagramAnalyticsReader({
        fetcher: async input => {
            const url = new URL(String(input))
            if (!url.pathname.endsWith('/insights')) {
                return Response.json({
                    id: '1789002',
                    media_type: 'IMAGE',
                    media_product_type: 'STORY',
                })
            }
            requestedMetrics.push(url.searchParams.get('metric') ?? '')
            return Response.json({
                data: [
                    { name: 'views', period: 'lifetime', values: [{ value: 120 }] },
                    { name: 'reach', period: 'lifetime', values: [{ value: 88 }] },
                    { name: 'shares', period: 'lifetime', values: [{ value: 2 }] },
                    { name: 'total_interactions', period: 'lifetime', values: [{ value: 5 }] },
                ],
            })
        },
    })

    const story = await reader.getMediaInsights({
        accessToken: 'ig-token',
        mediaId: '1789002',
    })
    expect(requestedMetrics).toEqual(['views,reach,shares,total_interactions'])
    expect(story.kind).toBe('available')
    if (story.kind !== 'available') throw new Error('Expected available story insights')
    expect(story.mediaProductType).toBe('STORY')
    expect(story.metrics.reach).toEqual({ value: 88, availability: 'measured', observedAt: null })
    expect(story.metrics.views).toEqual({
        value: 120,
        availability: 'measured',
        observedAt: null,
    })
    expect(story.metrics.likes.availability).toBe('not_supported')

    // Below 5-viewer threshold on a Story
    const lowViewers = createInstagramAnalyticsReader({
        fetcher: async input => {
            const url = new URL(String(input))
            if (!url.pathname.endsWith('/insights')) {
                return Response.json({ id: '1789003', media_product_type: 'STORY' })
            }
            return Response.json(
                {
                    error: {
                        code: 10,
                        message: 'Not enough viewers for the media to show insights',
                    },
                },
                { status: 400 }
            )
        },
    })
    const low = await lowViewers.getMediaInsights({
        accessToken: 'ig-token',
        mediaId: '1789003',
    })
    expect(low.kind).toBe('available')
    if (low.kind !== 'available') throw new Error('Expected not_reported story metrics')
    expect(low.metrics.reach.availability).toBe('not_reported')
    expect(low.metrics.views.availability).toBe('not_reported')
    expect(low.metrics.likes.availability).toBe('not_supported')
})

test('reads Instagram account insights with metric_type=total_value on Unified Graph host', async () => {
    const requests: URL[] = []
    const reader = createInstagramAnalyticsReader({
        fetcher: async input => {
            requests.push(new URL(String(input)))
            return Response.json({
                data: [
                    { name: 'views', period: 'day', total_value: { value: 1950 } },
                    { name: 'reach', period: 'day', total_value: { value: 1200 } },
                    { name: 'accounts_engaged', period: 'day', total_value: { value: 145 } },
                    { name: 'total_interactions', period: 'day', total_value: { value: 210 } },
                ],
            })
        },
    })

    const read = await reader.getAccountInsights({
        accessToken: 'fb-ig-token',
        accountId: '17841400001',
        graphOrigin: instagramFacebookGraphOrigin,
    })
    expect(requests[0]!.origin).toBe(instagramFacebookGraphOrigin)
    expect(requests[0]!.pathname).toBe(`/${INSTAGRAM_GRAPH_VERSION}/17841400001/insights`)
    expect(requests[0]!.searchParams.get('metric')).toBe(instagramAccountMetricNames.join(','))
    expect(requests[0]!.searchParams.get('metric_type')).toBe('total_value')
    expect(read).toEqual({
        kind: 'available',
        metrics: {
            views: { value: 1950, availability: 'measured', observedAt: null },
            reach: { value: 1200, availability: 'measured', observedAt: null },
            accounts_engaged: { value: 145, availability: 'measured', observedAt: null },
            total_interactions: { value: 210, availability: 'measured', observedAt: null },
        },
    })
})

test('maps Instagram Graph errors cleanly', async () => {
    const cases = [
        {
            status: 403,
            body: { error: { code: 10, message: 'Application does not have permission' } },
            expected: 'not_authorized',
        },
        {
            status: 400,
            body: { error: { code: 190, message: 'Invalid OAuth access token' } },
            expected: 'not_authorized',
        },
        {
            status: 429,
            body: { error: { code: 4, message: 'Application request limit reached' } },
            expected: 'rate_limited',
        },
        {
            status: 400,
            body: { error: { code: 80002, message: 'Too many calls to this Instagram account' } },
            expected: 'rate_limited',
        },
        {
            status: 400,
            body: {
                error: {
                    code: 100,
                    message: '(#100) Metric plays is no longer supported in this version',
                },
            },
            expected: 'not_supported',
        },
        {
            status: 404,
            body: { error: { code: 100, error_subcode: 33, message: 'Object does not exist' } },
            expected: 'not_found',
        },
    ] as const

    for (const entry of cases) {
        const reader = createInstagramAnalyticsReader({
            fetcher: async () => Response.json(entry.body, { status: entry.status }),
        })
        expect(
            await reader.getAccountInsights({
                accessToken: 'ig-token',
                accountId: '17841400001',
            })
        ).toEqual({ kind: 'unavailable', availability: entry.expected })
    }
})
