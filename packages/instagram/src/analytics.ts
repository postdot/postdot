import type { ProviderAnalyticsAvailability } from '@postdot/core'

import {
    INSTAGRAM_DIRECT_INSIGHTS_PERMISSION,
    INSTAGRAM_GRAPH_ORIGIN,
    INSTAGRAM_GRAPH_VERSION,
    INSTAGRAM_UNIFIED_INSIGHTS_PERMISSION,
    type InstagramFetcher,
} from './publisher'
import { instagramFacebookGraphOrigin } from './removal'

export const INSTAGRAM_ANALYTICS_GRAPH_VERSION = INSTAGRAM_GRAPH_VERSION

export type InstagramMediaProductType = 'FEED' | 'CAROUSEL_ALBUM' | 'REELS' | 'STORY'

/**
 * Instagram media insight metrics pinned to INSTAGRAM_GRAPH_VERSION (v26.0).
 * Legacy metrics (impressions, plays, clips_replays_count) were retired in v22+
 * in favor of unified `views`.
 */
export const INSTAGRAM_DEPRECATED_METRICS_BY_VERSION = {
    [INSTAGRAM_GRAPH_VERSION]: ['impressions', 'plays', 'clips_replays_count'] as const,
} as const

export const instagramMediaMetricNames = [
    'views',
    'reach',
    'likes',
    'comments',
    'shares',
    'saved',
    'total_interactions',
] as const
export type InstagramMediaMetricName = (typeof instagramMediaMetricNames)[number]

/**
 * Metrics supported per media product type in INSTAGRAM_GRAPH_VERSION.
 * Stories expose views, reach, shares, replies and total_interactions (likes, comments and
 * saved are not supported on Story insights, and stories expire after 24 hours).
 */
export const INSTAGRAM_MEDIA_METRICS_BY_TYPE: Readonly<
    Record<InstagramMediaProductType, readonly InstagramMediaMetricName[]>
> = {
    FEED: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'total_interactions'],
    CAROUSEL_ALBUM: [
        'views',
        'reach',
        'likes',
        'comments',
        'shares',
        'saved',
        'total_interactions',
    ],
    REELS: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'total_interactions'],
    STORY: ['views', 'reach', 'shares', 'total_interactions'],
}

/**
 * Instagram account insight metrics pinned to INSTAGRAM_GRAPH_VERSION (v26.0)
 * using `metric_type=total_value&period=day`.
 */
export const INSTAGRAM_ACCOUNT_METRICS_BY_VERSION = {
    [INSTAGRAM_GRAPH_VERSION]: [
        'views',
        'reach',
        'accounts_engaged',
        'total_interactions',
    ] as const,
} as const

export const instagramAccountMetricNames =
    INSTAGRAM_ACCOUNT_METRICS_BY_VERSION[INSTAGRAM_GRAPH_VERSION]
export type InstagramAccountMetricName = (typeof instagramAccountMetricNames)[number]

export const INSTAGRAM_ANALYTICS_MEDIA_PROVENANCE = `instagram.graph.${INSTAGRAM_GRAPH_VERSION}.media.insights`
export const INSTAGRAM_ANALYTICS_ACCOUNT_PROVENANCE = `instagram.graph.${INSTAGRAM_GRAPH_VERSION}.account.insights`

export function hasInstagramInsightsPermission(
    scopes: readonly string[],
    graphOrigin: string = INSTAGRAM_GRAPH_ORIGIN
): boolean {
    if (graphOrigin === instagramFacebookGraphOrigin) {
        return scopes.includes(INSTAGRAM_UNIFIED_INSIGHTS_PERMISSION)
    }
    return scopes.includes(INSTAGRAM_DIRECT_INSIGHTS_PERMISSION)
}

export type InstagramAnalyticsUnavailable = Exclude<
    ProviderAnalyticsAvailability,
    'measured' | 'not_reported'
>

export interface InstagramAnalyticsMetric {
    readonly value: number | null
    readonly availability: 'measured' | 'not_reported' | 'not_supported' | 'invalid_response'
    readonly observedAt: number | null
}

export type InstagramMediaInsightsRead =
    | {
          readonly kind: 'available'
          readonly mediaProductType: InstagramMediaProductType
          readonly metrics: Readonly<Record<InstagramMediaMetricName, InstagramAnalyticsMetric>>
      }
    | {
          readonly kind: 'unavailable'
          readonly availability: InstagramAnalyticsUnavailable
      }

export type InstagramAccountInsightsRead =
    | {
          readonly kind: 'available'
          readonly metrics: Readonly<Record<InstagramAccountMetricName, InstagramAnalyticsMetric>>
      }
    | {
          readonly kind: 'unavailable'
          readonly availability: InstagramAnalyticsUnavailable
      }

export interface InstagramAnalyticsReader {
    getMediaInsights(input: {
        readonly accessToken: string
        readonly mediaId: string
        readonly graphOrigin?: string
        readonly mediaProductType?: InstagramMediaProductType
    }): Promise<InstagramMediaInsightsRead>
    getAccountInsights(input: {
        readonly accessToken: string
        readonly accountId: string
        readonly graphOrigin?: string
    }): Promise<InstagramAccountInsightsRead>
}

export function createInstagramAnalyticsReader(
    options: {
        readonly fetcher?: InstagramFetcher
        readonly timeoutMs?: number
    } = {}
): InstagramAnalyticsReader {
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? 15_000
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
        throw new RangeError('Instagram analytics timeout must be between 1 and 60000 milliseconds')
    }

    async function callJson(
        origin: string,
        path: string,
        query: URLSearchParams,
        token: string
    ): Promise<
        | { readonly ok: true; readonly value: unknown }
        | {
              readonly ok: false
              readonly availability: InstagramAnalyticsUnavailable | 'not_reported'
          }
    > {
        const url = new URL(`${origin}/${INSTAGRAM_GRAPH_VERSION}/${path}`)
        url.search = query.toString()

        const controller = new AbortController()
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = new Promise<{
            readonly ok: false
            readonly availability: InstagramAnalyticsUnavailable
        }>(resolve => {
            timer = setTimeout(() => {
                controller.abort()
                resolve({ ok: false, availability: 'temporarily_unavailable' })
            }, timeoutMs)
        })

        async function read(): Promise<
            | { readonly ok: true; readonly value: unknown }
            | {
                  readonly ok: false
                  readonly availability: InstagramAnalyticsUnavailable | 'not_reported'
              }
        > {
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
                    ok: false,
                    availability: classifyInstagramInsightsError(response.status, envelope),
                }
            }
            return { ok: true, value: envelope }
        }

        try {
            return await Promise.race([read(), deadline])
        } catch {
            return { ok: false, availability: 'temporarily_unavailable' }
        } finally {
            clearTimeout(timer)
        }
    }

    function normalizeOrigin(graphOrigin?: string): string | null {
        const origin = graphOrigin ?? INSTAGRAM_GRAPH_ORIGIN
        if (origin !== INSTAGRAM_GRAPH_ORIGIN && origin !== instagramFacebookGraphOrigin)
            return null
        return origin
    }

    function normalizeToken(accessToken: string): string | null {
        const token = accessToken.trim()
        return token && /^[\x21-\x7e]{1,4096}$/.test(token) ? token : null
    }

    return {
        async getMediaInsights({ accessToken, mediaId, graphOrigin, mediaProductType }) {
            const origin = normalizeOrigin(graphOrigin)
            if (!origin || !/^[1-9]\d{0,63}$/.test(mediaId)) {
                return { kind: 'unavailable', availability: 'invalid_response' }
            }
            const token = normalizeToken(accessToken)
            if (!token) {
                return { kind: 'unavailable', availability: 'not_authorized' }
            }

            let resolvedType: InstagramMediaProductType = mediaProductType ?? 'FEED'
            if (mediaProductType === undefined) {
                const metadata = await callJson(
                    origin,
                    mediaId,
                    new URLSearchParams({ fields: 'media_type,media_product_type' }),
                    token
                )
                if (!metadata.ok) {
                    if (metadata.availability === 'not_reported') {
                        return { kind: 'unavailable', availability: 'not_found' }
                    }
                    return { kind: 'unavailable', availability: metadata.availability }
                }
                resolvedType = resolveMediaProductType(metadata.value)
            }

            const deprecated = new Set<string>(
                INSTAGRAM_DEPRECATED_METRICS_BY_VERSION[INSTAGRAM_GRAPH_VERSION]
            )
            const supportedForType = INSTAGRAM_MEDIA_METRICS_BY_TYPE[resolvedType].filter(
                name => !deprecated.has(name)
            )
            const supportedSet = new Set<string>(supportedForType)

            const insights = await callJson(
                origin,
                `${mediaId}/insights`,
                new URLSearchParams({ metric: supportedForType.join(',') }),
                token
            )
            if (!insights.ok) {
                if (insights.availability === 'not_reported') {
                    // Story below viewer threshold (<5 viewers) returns code 10 "not enough viewers".
                    const metrics = {} as Record<InstagramMediaMetricName, InstagramAnalyticsMetric>
                    for (const name of instagramMediaMetricNames) {
                        metrics[name] = {
                            value: null,
                            availability: supportedSet.has(name) ? 'not_reported' : 'not_supported',
                            observedAt: null,
                        }
                    }
                    return { kind: 'available', mediaProductType: resolvedType, metrics }
                }
                return { kind: 'unavailable', availability: insights.availability }
            }

            if (!isRecord(insights.value) || !Array.isArray(insights.value.data)) {
                return { kind: 'unavailable', availability: 'invalid_response' }
            }

            const parsed = new Map<string, InstagramAnalyticsMetric>()
            for (const item of insights.value.data) {
                if (!isRecord(item) || typeof item.name !== 'string') continue
                parsed.set(item.name, parseInstagramInsightMetric(item))
            }

            const metrics = {} as Record<InstagramMediaMetricName, InstagramAnalyticsMetric>
            for (const name of instagramMediaMetricNames) {
                if (!supportedSet.has(name)) {
                    metrics[name] = {
                        value: null,
                        availability: 'not_supported',
                        observedAt: null,
                    }
                } else {
                    metrics[name] = parsed.get(name) ?? {
                        value: null,
                        availability: 'not_reported',
                        observedAt: null,
                    }
                }
            }
            return { kind: 'available', mediaProductType: resolvedType, metrics }
        },

        async getAccountInsights({ accessToken, accountId, graphOrigin }) {
            const origin = normalizeOrigin(graphOrigin)
            if (!origin || !/^[1-9]\d{0,63}$/.test(accountId)) {
                return { kind: 'unavailable', availability: 'invalid_response' }
            }
            const token = normalizeToken(accessToken)
            if (!token) {
                return { kind: 'unavailable', availability: 'not_authorized' }
            }

            const insights = await callJson(
                origin,
                `${accountId}/insights`,
                new URLSearchParams({
                    metric: instagramAccountMetricNames.join(','),
                    period: 'day',
                    metric_type: 'total_value',
                }),
                token
            )
            if (!insights.ok) {
                return {
                    kind: 'unavailable',
                    availability:
                        insights.availability === 'not_reported'
                            ? 'temporarily_unavailable'
                            : insights.availability,
                }
            }
            if (!isRecord(insights.value) || !Array.isArray(insights.value.data)) {
                return { kind: 'unavailable', availability: 'invalid_response' }
            }

            const parsed = new Map<string, InstagramAnalyticsMetric>()
            for (const item of insights.value.data) {
                if (!isRecord(item) || typeof item.name !== 'string') continue
                parsed.set(item.name, parseInstagramInsightMetric(item))
            }

            const metrics = {} as Record<InstagramAccountMetricName, InstagramAnalyticsMetric>
            for (const name of instagramAccountMetricNames) {
                metrics[name] = parsed.get(name) ?? {
                    value: null,
                    availability: 'not_reported',
                    observedAt: null,
                }
            }
            return { kind: 'available', metrics }
        },
    }
}

function resolveMediaProductType(payload: unknown): InstagramMediaProductType {
    if (!isRecord(payload)) return 'FEED'
    const product = payload.media_product_type
    if (product === 'REELS') return 'REELS'
    if (product === 'STORY') return 'STORY'
    const mediaType = payload.media_type
    if (mediaType === 'CAROUSEL_ALBUM') return 'CAROUSEL_ALBUM'
    return 'FEED'
}

function classifyInstagramInsightsError(
    status: number,
    envelope: unknown
): InstagramAnalyticsUnavailable | 'not_reported' {
    if (status === 429) return 'rate_limited'
    if (status === 401 || status === 403) return 'not_authorized'

    if (isRecord(envelope) && isRecord(envelope.error)) {
        const code = envelope.error.code
        const subcode = envelope.error.error_subcode
        const message = typeof envelope.error.message === 'string' ? envelope.error.message : ''

        if (code === 10 && /not enough viewers/i.test(message)) {
            return 'not_reported'
        }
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
            if (
                /valid insights metric|deprecated|no longer supported|not supported for/i.test(
                    message
                )
            ) {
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

function parseInstagramInsightMetric(item: Record<string, unknown>): InstagramAnalyticsMetric {
    // metric_type=total_value responses put the value in total_value.value
    if (isRecord(item.total_value) && Object.hasOwn(item.total_value, 'value')) {
        const raw = item.total_value.value
        if (raw === null || raw === undefined) {
            return { value: null, availability: 'not_reported', observedAt: null }
        }
        if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
            return { value: raw === 0 ? 0 : raw, availability: 'measured', observedAt: null }
        }
        return { value: null, availability: 'invalid_response', observedAt: null }
    }

    if (!Array.isArray(item.values) || item.values.length === 0) {
        return { value: null, availability: 'not_reported', observedAt: null }
    }
    const latest = item.values[item.values.length - 1]
    if (!isRecord(latest)) {
        return { value: null, availability: 'invalid_response', observedAt: null }
    }
    const observedAt = parseOptionalIsoTimestamp(latest.end_time)
    const raw = latest.value
    if (raw === undefined || raw === null) {
        return { value: null, availability: 'not_reported', observedAt }
    }
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
        return { value: raw === 0 ? 0 : raw, availability: 'measured', observedAt }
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
