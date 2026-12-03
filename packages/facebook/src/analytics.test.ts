import { expect, test } from 'bun:test'

import {
    createFacebookAnalyticsReader,
    FACEBOOK_ANALYTICS_GRAPH_VERSION,
    facebookPageMetricNames,
    facebookPostMetricNames,
    hasFacebookInsightsPermission,
} from './analytics'
import { FACEBOOK_GRAPH_VERSION, FACEBOOK_INSIGHTS_PERMISSION } from './publisher'

test('pins Facebook insight metric names to FACEBOOK_GRAPH_VERSION', () => {
    expect(FACEBOOK_ANALYTICS_GRAPH_VERSION).toBe(FACEBOOK_GRAPH_VERSION)
    expect(facebookPostMetricNames).toEqual([
        'post_media_view',
        'post_total_media_view_unique',
        'post_reactions_by_type_total',
        'post_clicks',
    ])
    expect(facebookPageMetricNames).toEqual([
        'page_follows',
        'page_media_view',
        'page_views_total',
        'page_post_engagements',
    ])
    expect(hasFacebookInsightsPermission(['pages_manage_posts'])).toBe(false)
    expect(
        hasFacebookInsightsPermission(['pages_manage_posts', FACEBOOK_INSIGHTS_PERMISSION])
    ).toBe(true)
})

test('reads Facebook Page post insights including summed reaction breakdown maps', async () => {
    const requests: { url: URL; auth: string | null }[] = []
    const reader = createFacebookAnalyticsReader({
        fetcher: async (input, init) => {
            const headers = new Headers(init?.headers)
            requests.push({ url: new URL(String(input)), auth: headers.get('authorization') })
            expect(init?.method).toBe('GET')
            expect(init?.redirect).toBe('error')
            return Response.json({
                data: [
                    {
                        name: 'post_media_view',
                        period: 'lifetime',
                        values: [{ value: 1420 }],
                    },
                    {
                        name: 'post_total_media_view_unique',
                        period: 'lifetime',
                        values: [{ value: 980 }],
                    },
                    {
                        name: 'post_reactions_by_type_total',
                        period: 'lifetime',
                        values: [{ value: { like: 24, love: 6, wow: 2 } }],
                    },
                    {
                        name: 'post_clicks',
                        period: 'lifetime',
                        values: [{ value: 0 }],
                    },
                ],
            })
        },
    })

    const read = await reader.getPostInsights({
        pageToken: 'page-token',
        pageId: '123456',
        postId: '123456_789012',
    })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url.origin).toBe('https://graph.facebook.com')
    expect(requests[0]!.url.pathname).toBe(`/${FACEBOOK_GRAPH_VERSION}/123456_789012/insights`)
    expect(requests[0]!.url.searchParams.get('metric')).toBe(facebookPostMetricNames.join(','))
    expect(requests[0]!.auth).toBe('Bearer page-token')
    expect(read).toEqual({
        kind: 'available',
        metrics: {
            post_media_view: { value: 1420, availability: 'measured', observedAt: null },
            post_total_media_view_unique: {
                value: 980,
                availability: 'measured',
                observedAt: null,
            },
            post_reactions_by_type_total: {
                value: 32,
                availability: 'measured',
                observedAt: null,
            },
            post_clicks: { value: 0, availability: 'measured', observedAt: null },
        },
    })
})

test('reads Facebook Page insights using the latest daily value and end_time', async () => {
    const requests: URL[] = []
    const reader = createFacebookAnalyticsReader({
        fetcher: async input => {
            requests.push(new URL(String(input)))
            return Response.json({
                data: [
                    {
                        name: 'page_follows',
                        period: 'day',
                        values: [
                            { value: 500, end_time: '2026-12-01T08:00:00+0000' },
                            { value: 512, end_time: '2026-12-02T08:00:00+0000' },
                        ],
                    },
                    {
                        name: 'page_media_view',
                        period: 'day',
                        values: [{ value: 2300, end_time: '2026-12-02T08:00:00+0000' }],
                    },
                    {
                        name: 'page_views_total',
                        period: 'day',
                        values: [],
                    },
                ],
            })
        },
    })

    const read = await reader.getPageInsights({
        pageToken: 'page-token',
        pageId: '123456',
    })
    expect(requests[0]!.pathname).toBe(`/${FACEBOOK_GRAPH_VERSION}/123456/insights`)
    expect(requests[0]!.searchParams.get('period')).toBe('day')
    expect(read.kind).toBe('available')
    if (read.kind !== 'available') throw new Error('Expected available page insights')
    expect(read.metrics.page_follows).toEqual({
        value: 512,
        availability: 'measured',
        observedAt: Date.parse('2026-12-02T08:00:00+0000'),
    })
    expect(read.metrics.page_media_view.value).toBe(2300)
    expect(read.metrics.page_views_total).toEqual({
        value: null,
        availability: 'not_reported',
        observedAt: null,
    })
    expect(read.metrics.page_post_engagements).toEqual({
        value: null,
        availability: 'not_reported',
        observedAt: null,
    })
})

test('maps Facebook Graph error codes and invalid inputs cleanly', async () => {
    const cases = [
        {
            status: 403,
            body: { error: { code: 10, message: 'Missing read_insights permission' } },
            expected: 'not_authorized',
        },
        {
            status: 400,
            body: { error: { code: 190, message: 'Invalid OAuth access token' } },
            expected: 'not_authorized',
        },
        {
            status: 400,
            body: { error: { code: 200, message: 'Permissions error' } },
            expected: 'not_authorized',
        },
        {
            status: 429,
            body: { error: { code: 32, message: 'Page request limit reached' } },
            expected: 'rate_limited',
        },
        {
            status: 400,
            body: { error: { code: 80001, message: 'Too many calls to this Page account' } },
            expected: 'rate_limited',
        },
        {
            status: 400,
            body: {
                error: {
                    code: 100,
                    error_subcode: 33,
                    message: 'Unsupported get request. Object does not exist.',
                },
            },
            expected: 'not_found',
        },
        {
            status: 400,
            body: {
                error: {
                    code: 100,
                    message: '(#100) The value must be a valid insights metric',
                },
            },
            expected: 'not_supported',
        },
        {
            status: 503,
            body: { error: { code: 2, message: 'Service temporarily unavailable' } },
            expected: 'temporarily_unavailable',
        },
    ] as const

    for (const entry of cases) {
        const reader = createFacebookAnalyticsReader({
            fetcher: async () => Response.json(entry.body, { status: entry.status }),
        })
        expect(
            await reader.getPostInsights({
                pageToken: 'page-token',
                pageId: '123456',
                postId: '123456_789012',
            })
        ).toEqual({ kind: 'unavailable', availability: entry.expected })
    }

    const reader = createFacebookAnalyticsReader({
        fetcher: async () => Response.json({ data: [] }),
    })
    expect(
        await reader.getPostInsights({
            pageToken: 'page-token',
            pageId: '123456',
            postId: '999999_789012',
        })
    ).toEqual({ kind: 'unavailable', availability: 'invalid_response' })
})
