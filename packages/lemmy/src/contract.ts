import type { ExternalEffectOutcome } from '@postdot/core'

export const LEMMY_PROVIDER = 'lemmy' as const
export const LEMMY_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const LEMMY_MAX_TITLE_LENGTH = 200 as const
export const LEMMY_MAX_BODY_LENGTH = 10_000 as const
export const LEMMY_MAX_SITE_URL_LENGTH = 2_048 as const
export const LEMMY_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const LEMMY_MAX_COMMUNITY_NAME_LENGTH = 255 as const
export const LEMMY_MAX_URL_LENGTH = 2_048 as const
export const LEMMY_DEFAULT_TIMEOUT_MS = 30_000 as const
/**
 * `GET /api/v3/site` returns the full site view plus the authenticated
 * user's view (blocks, follows and related records), which can exceed the
 * shared 64 KiB outbound response limit. Lemmy callers must allow up to
 * this many response bytes.
 */
export const LEMMY_MAX_RESPONSE_BYTES = 262_144 as const

export type LemmyPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'
    | 'not_found'

export type LemmyRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type LemmyAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'

export type LemmyPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: LemmyRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: LemmyPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: LemmyAmbiguousFailureCode
      })

export type LemmyOperationFailure = LemmyPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type LemmyOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: LemmyOperationFailure }

export interface LemmyConnection {
    readonly accountId: string
    readonly username: string
    readonly siteUrl: string
    readonly communityId: number
    readonly communityName: string
}

export interface PublishLemmyPostInput {
    readonly siteUrl: string
    readonly accessToken: string
    readonly communityId: number
    readonly title: string
    readonly bodyText: string
    readonly url?: string
    readonly nsfw?: boolean
}

export interface VerifyLemmyConnectionInput {
    readonly siteUrl: string
    readonly accessToken: string
    readonly communityName: string
}

export interface LemmyPublisher {
    verifyConnection(
        input: VerifyLemmyConnectionInput
    ): Promise<LemmyOperationResult<LemmyConnection>>
    publishPost(input: PublishLemmyPostInput): Promise<LemmyPublishOutcome>
}

export type LemmyFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface LemmyPublisherOptions {
    readonly fetcher: LemmyFetcher
    readonly timeoutMs?: number
}
