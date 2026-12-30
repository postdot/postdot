import type { ExternalEffectOutcome } from '@postdot/core'

export const DAILYDEV_PROVIDER = 'dailydev' as const
export const DAILYDEV_API_BASE_URL = 'https://api.daily.dev/public/v1' as const
export const DAILYDEV_TOKEN_SETTINGS_URL = 'https://daily.dev/settings/api' as const
export const DAILYDEV_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const DAILYDEV_MAX_TITLE_LENGTH = 250 as const
export const DAILYDEV_MAX_BODY_LENGTH = 20_000 as const
export const DAILYDEV_MAX_COMMENTARY_LENGTH = 250 as const
export const DAILYDEV_MAX_URL_LENGTH = 2_048 as const
export const DAILYDEV_MAX_IMAGES = 1 as const
export const DAILYDEV_DEFAULT_TIMEOUT_MS = 30_000 as const
export const DAILYDEV_MAX_SQUADS_LIMIT = 100 as const
export const DAILYDEV_MAX_COMMENTS = 100 as const
export const DAILYDEV_MAX_COMMENT_DEPTH = 6 as const

export const dailydevPostMetricNames = [
    'impressions',
    'reach',
    'clicks',
    'upvotes',
    'comments',
    'bookmarks',
    'shares',
] as const

export type DailydevPostMetricName = (typeof dailydevPostMetricNames)[number]

export type DailydevDestination =
    | {
          readonly type: 'account'
          readonly id: string
          readonly name: string | null
      }
    | {
          readonly type: 'channel'
          readonly id: string
          readonly name: string | null
      }

export type DailydevPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'not_found'
    | 'invalid_request'

export type DailydevRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type DailydevAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'
    | 'pending_moderation'

export type DailydevPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: DailydevRetryableFailureCode
          readonly retryAfterMs?: number
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: DailydevPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: DailydevAmbiguousFailureCode
          readonly pendingId?: string
      })

export type DailydevOperationFailure = DailydevPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type DailydevOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: DailydevOperationFailure }

export type DailydevAnalyticsResult =
    | { readonly kind: 'success'; readonly value: DailydevPostAnalytics }
    | { readonly kind: 'not_ready' }
    | { readonly kind: 'failure'; readonly outcome: DailydevOperationFailure }

export interface DailydevProfile {
    readonly id: string
    readonly name: string
    readonly username: string | null
    readonly permalink: string | null
    readonly image: string | null
}

export interface DailydevSquad {
    readonly id: string
    readonly name: string
    readonly handle: string | null
    readonly permalink: string | null
    readonly image: string | null
    readonly role: string | null
    readonly apiPosting: boolean | null
}

export interface DailydevSquadPage {
    readonly squads: readonly DailydevSquad[]
    readonly hasNextPage: boolean
    readonly cursor: string | null
}

export interface DailydevPostAnalytics {
    readonly postId: string
    readonly impressions: number
    readonly reach: number
    readonly clicks: number
    readonly upvotes: number
    readonly comments: number
    readonly bookmarks: number
    readonly shares: number
    readonly limitedReachReason: string | null
}

export type PublishDailydevPostInput =
    | {
          readonly apiKey: string
          readonly destination: DailydevDestination
          readonly url: string
          readonly commentary?: string
          readonly title?: never
          readonly content?: never
          readonly imageUrl?: never
      }
    | {
          readonly apiKey: string
          readonly destination: DailydevDestination
          readonly title: string
          readonly content?: string
          readonly imageUrl?: string
          readonly url?: never
          readonly commentary?: never
      }

export interface DailydevPublisher {
    getProfile(apiKey: string): Promise<DailydevOperationResult<DailydevProfile>>
    listSquads(
        apiKey: string,
        options?: { readonly limit?: number; readonly cursor?: string }
    ): Promise<DailydevOperationResult<DailydevSquadPage>>
    getPostAnalytics(input: {
        readonly apiKey: string
        readonly postId: string
    }): Promise<DailydevAnalyticsResult>
    publishPost(input: PublishDailydevPostInput): Promise<DailydevPublishOutcome>
}

export type DailydevFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface DailydevPublisherOptions {
    readonly baseUrl?: string
    readonly fetcher?: DailydevFetcher
    readonly timeoutMs?: number
    readonly now?: () => number
}
