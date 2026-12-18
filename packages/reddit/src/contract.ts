import type { ExternalEffectOutcome } from '@postdot/core'

export const REDDIT_PROVIDER = 'reddit' as const
export const REDDIT_API_BASE_URL = 'https://oauth.reddit.com' as const
export const REDDIT_OAUTH_BASE_URL = 'https://www.reddit.com' as const
export const REDDIT_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const REDDIT_USER_AGENT = 'postdot/0.1.0 (https://postdot.app)' as const
export const REDDIT_MAX_TITLE_LENGTH = 300 as const
export const REDDIT_MAX_TEXT_LENGTH = 40_000 as const
export const REDDIT_MAX_URL_LENGTH = 2_048 as const
export const REDDIT_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const REDDIT_MAX_REFRESH_TOKEN_LENGTH = 4_096 as const
export const REDDIT_MAX_CLIENT_SECRET_LENGTH = 4_096 as const
export const REDDIT_MAX_SUBREDDIT_LENGTH = 21 as const
export const REDDIT_MAX_FLAIR_ID_LENGTH = 64 as const
export const REDDIT_DEFAULT_TIMEOUT_MS = 30_000 as const
/**
 * Reddit verification and submission responses are small JSON documents.
 * Callers route requests through Postdot's outbound fetcher and must allow
 * at most this many response bytes.
 */
export const REDDIT_MAX_RESPONSE_BYTES = 65_536 as const

export const redditPostKinds = ['self', 'link'] as const

export type RedditPostKind = (typeof redditPostKinds)[number]

export type RedditPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'
    | 'invalid_content'

export type RedditRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type RedditAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'

export type RedditPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: RedditRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: RedditPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: RedditAmbiguousFailureCode
      })

export type RedditOperationFailure = RedditPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type RedditOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: RedditOperationFailure }

export interface RedditConnection {
    readonly accountId: string
    readonly username: string
    readonly subreddit: string
    readonly subredditName: string | null
    readonly subredditType: string | null
}

export interface PublishRedditPostInput {
    readonly accessToken: string
    readonly subreddit: string
    readonly title: string
    readonly text?: string
    readonly url?: string
    readonly flairId?: string
    readonly nsfw?: boolean
    readonly spoiler?: boolean
    readonly apiBaseUrl?: string
}

export interface VerifyRedditConnectionInput {
    readonly accessToken: string
    readonly subreddit: string
    readonly apiBaseUrl?: string
}

export interface RedditPublisher {
    verifyConnection(
        input: VerifyRedditConnectionInput
    ): Promise<RedditOperationResult<RedditConnection>>
    publishPost(input: PublishRedditPostInput): Promise<RedditPublishOutcome>
}

export type RedditFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface RedditPublisherOptions {
    readonly fetcher: RedditFetcher
    readonly apiBaseUrl?: string
    readonly timeoutMs?: number
}
