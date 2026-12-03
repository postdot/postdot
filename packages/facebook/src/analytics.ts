import type { ProviderAnalyticsAvailability } from '@postdot/core'

import {
    FACEBOOK_GRAPH_VERSION,
    FACEBOOK_INSIGHTS_PERMISSION,
    isFacebookPagePostId,
    type FacebookFetcher,
} from './publisher'

export const FACEBOOK_ANALYTICS_GRAPH_VERSION = FACEBOOK_GRAPH_VERSION

/**
 * Facebook Page post insight metrics pinned to FACEBOOK_GRAPH_VERSION.
 * Meta deprecated post_impressions / post_impressions_unique globally in favor
 * of post_media_view / post_total_media_view_unique.
 */
export const FACEBOOK_POST_INSIGHTS_METRICS_BY_VERSION = {
    [FACEBOOK_GRAPH_VERSION]: [
        'post_media_view',
        'post_total_media_view_unique',
        'post_reactions_by_type_total',
        'post_clicks',
    ] as const,
} as const

/**
 * Facebook Page account insight metrics pinned to FACEBOOK_GRAPH_VERSION.
 * Uses page_media_view instead of deprecated page_impressions.
 */
export const FACEBOOK_PAGE_INSIGHTS_METRICS_BY_VERSION = {
    [FACEBOOK_GRAPH_VERSION]: [
        'page_follows',
        'page_media_view',
        'page_views_total',
        'page_post_engagements',
    ] as const,
} as const

export const facebookPostMetricNames =
    FACEBOOK_POST_INSIGHTS_METRICS_BY_VERSION[FACEBOOK_GRAPH_VERSION]
export type FacebookPostMetricName = (typeof facebookPostMetricNames)[number]

export const facebookPageMetricNames =
    FACEBOOK_PAGE_INSIGHTS_METRICS_BY_VERSION[FACEBOOK_GRAPH_VERSION]
export type FacebookPageMetricName = (typeof facebookPageMetricNames)[number]

export const FACEBOOK_ANALYTICS_POST_PROVENANCE = `facebook.graph.${FACEBOOK_GRAPH_VERSION}.post.insights`
export const FACEBOOK_ANALYTICS_PAGE_PROVENANCE = `facebook.graph.${FACEBOOK_GRAPH_VERSION}.page.insights`

export function hasFacebookInsightsPermission(scopes: readonly string[]): boolean {
    return scopes.includes(FACEBOOK_INSIGHTS_PERMISSION)
}

export type FacebookAnalyticsUnavailable = Exclude<
    ProviderAnalyticsAvailability,
    'measured' | 'not_reported'
>

export interface FacebookAnalyticsMetric {
    readonly value: number | null
    readonly availability: 'measured' | 'not_reported' | 'invalid_response'
    readonly observedAt: number | null
}

export type FacebookPostInsightsRead =
    | {
          readonly kind: 'available'
          readonly metrics: Readonly<Record<FacebookPostMetricName, FacebookAnalyticsMetric>>
      }
    | {
          readonly kind: 'unavailable'
          readonly availability: FacebookAnalyticsUnavailable
      }

export type FacebookPageInsightsRead =
    | {
          readonly kind: 'available'
          readonly metrics: Readonly<Record<FacebookPageMetricName, FacebookAnalyticsMetric>>
      }
    | {
          readonly kind: 'unavailable'
          readonly availability: FacebookAnalyticsUnavailable
      }

export interface FacebookAnalyticsReader {
    getPostInsights(input: {
        readonly pageToken: string
        readonly pageId: string
        readonly postId: string
    }): Promise<FacebookPostInsightsRead>
    getPageInsights(input: {
        readonly pageToken: string
        readonly pageId: string
    }): Promise<FacebookPageInsightsRead>
}

const graphOrigin = 'https://graph.facebook.com'

export function createFacebookAnalyticsReader(
    options: {
        readonly fetcher?: FacebookFetcher
        readonly timeoutMs?: number
    } = {}
): FacebookAnalyticsReader {
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? 15_000
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
        throw new RangeError('Facebook analytics timeout must be between 1 and 60000 milliseconds')
    }

    async function fetchInsights<const MetricName extends string>(
        path: string,
        pageToken: string,
        metrics: readonly MetricName[],
        period?: 'day' | 'lifetime'
    ): Promise<
        | {
              readonly kind: 'available'
              readonly metrics: Readonly<Record<MetricName, FacebookAnalyticsMetric>>
          }
        | {
              readonly kind: 'unavailable'
              readonly availability: FacebookAnalyticsUnavailable
          }
    > {
        const token = pageToken.trim()
        if (!token || !/^[\x21-\x7e]{1,4096}$/.test(token)) {
            return { kind: 'unavailable', availability: 'not_authorized' }
        }

        const url = new URL(`${graphOrigin}/${FACEBOOK_GRAPH_VERSION}/${path}`)
        url.searchParams.set('metric', metrics.join(','))
        if (period) url.searchParams.set('period', period)

        const controller = new AbortController()
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = new Promise<
            | {
                  readonly kind: 'available'
                  readonly metrics: Readonly<Record<MetricName, FacebookAnalyticsMetric>>
              }
            | {
                  readonly kind: 'unavailable'
                  readonly availability: FacebookAnalyticsUnavailable
              }
        >(resolve => {
            timer = setTimeout(() => {
                controller.abort()
                resolve({ kind: 'unavailable', availability: 'temporarily_unavailable' })
            }, timeoutMs)
        })

        async function read() {
            const response = await fetcher(url, {
                method: 'GET',
                headers: {
                    accept: 'application/json',
                    authorization: `Bearer ${token}`,
                },
                credentials: 'omit',
                redirect: 'error',
                signal: controller.signal,
            })

            const envelope: unknown = await response.json().catch(() => null)
            if (!response.ok || (isRecord(envelope) && Object.hasOwn(envelope, 'error'))) {
                return {
                    kind: 'unavailable' as const,
                    availability: classifyFacebookInsightsError(response.status, envelope),
                }
            }

            if (!isRecord(envelope) || !Array.isArray(envelope.data)) {
                return { kind: 'unavailable' as const, availability: 'invalid_response' as const }
            }

            const parsed = new Map<string, FacebookAnalyticsMetric>()
            for (const item of envelope.data) {
                if (!isRecord(item) || typeof item.name !== 'string') continue
                parsed.set(item.name, parseInsightMetric(item.values))
            }

            const result = {} as Record<MetricName, FacebookAnalyticsMetric>
            for (const name of metrics) {
                result[name] = parsed.get(name) ?? {
                    value: null,
                    availability: 'not_reported',
                    observedAt: null,
                }
            }
            return { kind: 'available' as const, metrics: result }
        }

        try {
            return await Promise.race([read(), deadline])
        } catch {
            return { kind: 'unavailable', availability: 'temporarily_unavailable' }
        } finally {
            clearTimeout(timer)
        }
    }

    return {
        async getPostInsights({ pageToken, pageId, postId }) {
            if (!/^[1-9]\d{0,63}$/.test(pageId) || !isFacebookPagePostId(postId, pageId)) {
                return { kind: 'unavailable', availability: 'invalid_response' }
            }
            return fetchInsights(`${postId}/insights`, pageToken, facebookPostMetricNames)
        },

        async getPageInsights({ pageToken, pageId }) {
            if (!/^[1-9]\d{0,63}$/.test(pageId)) {
                return { kind: 'unavailable', availability: 'invalid_response' }
            }
            return fetchInsights(`${pageId}/insights`, pageToken, facebookPageMetricNames, 'day')
        },
    }
}

function classifyFacebookInsightsError(
    status: number,
    envelope: unknown
): FacebookAnalyticsUnavailable {
    if (status === 429) return 'rate_limited'
    if (status === 401 || status === 403) return 'not_authorized'

    if (isRecord(envelope) && isRecord(envelope.error)) {
        const code = envelope.error.code
        const subcode = envelope.error.error_subcode
        const message = typeof envelope.error.message === 'string' ? envelope.error.message : ''

        if (code === 190 || code === 10 || code === 200 || code === 283) {
            return 'not_authorized'
        }
        // Application, user and Business Use Case (80001-80014) throttles.
        if (
            code === 4 ||
            code === 17 ||
            code === 32 ||
            code === 613 ||
            (typeof code === 'number' && code >= 80_001 && code <= 80_014)
        ) {
            return 'rate_limited'
        }
        if (code === 100) {
            if (subcode === 33 || /does not exist|unsupported get request/i.test(message)) {
                return 'not_found'
            }
            if (/valid insights metric|deprecated|invalid metric/i.test(message)) {
                return 'not_supported'
            }
            return 'not_found'
        }
        if (code === 803) {
            return 'not_found'
        }
    }

    if (status === 404 || status === 410) return 'not_found'
    if (status >= 500) return 'temporarily_unavailable'
    return 'invalid_response'
}

function parseInsightMetric(values: unknown): FacebookAnalyticsMetric {
    if (!Array.isArray(values) || values.length === 0) {
        return { value: null, availability: 'not_reported', observedAt: null }
    }
    const latest = values[values.length - 1]
    if (!isRecord(latest)) {
        return { value: null, availability: 'invalid_response', observedAt: null }
    }
    const observedAt = parseOptionalIsoTimestamp(latest.end_time)
    const raw = latest.value
    if (raw === undefined || raw === null) {
        return { value: null, availability: 'not_reported', observedAt }
    }
    if (typeof raw === 'number') {
        if (!Number.isFinite(raw) || raw < 0) {
            return { value: null, availability: 'invalid_response', observedAt }
        }
        return { value: raw === 0 ? 0 : raw, availability: 'measured', observedAt }
    }
    // Breakdown maps such as post_reactions_by_type_total ({ like: 12, love: 3 }).
    if (isRecord(raw)) {
        let total = 0
        for (const entry of Object.values(raw)) {
            if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0) {
                return { value: null, availability: 'invalid_response', observedAt }
            }
            total += entry
        }
        return { value: total === 0 ? 0 : total, availability: 'measured', observedAt }
    }
    return { value: null, availability: 'invalid_response', observedAt }
}

function parseOptionalIsoTimestamp(value: unknown): number | null {
    if (typeof value !== 'string' || !value.trim()) return null
    const parsed = Date.parse(value)
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}
