import type { ExternalEffectOutcome } from '@postdot/core'

export const PINTEREST_PROVIDER = 'pinterest' as const
export const PINTEREST_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const PINTEREST_API_BASE_URL = 'https://api.pinterest.com/v5' as const
export const PINTEREST_MAX_TITLE_LENGTH = 100 as const
export const PINTEREST_MAX_DESCRIPTION_LENGTH = 800 as const
export const PINTEREST_MAX_ALT_TEXT_LENGTH = 500 as const
export const PINTEREST_MAX_LINK_LENGTH = 2_048 as const
export const PINTEREST_MAX_IMAGES = 5 as const
export const PINTEREST_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const PINTEREST_MAX_BOARD_ID_LENGTH = 64 as const
export const PINTEREST_MAX_IMAGE_URL_LENGTH = 2_048 as const
export const PINTEREST_MAX_BASE64_LENGTH = 32_000_000 as const
export const PINTEREST_DEFAULT_TIMEOUT_MS = 30_000 as const
export const PINTEREST_MAX_RESPONSE_BYTES = 65_536 as const

export type PinterestPermanentFailureCode =
    | 'invalid_input'
    | 'invalid_content'
    | 'unauthorized'
    | 'forbidden'
    | 'invalid_request'
    | 'not_found'

export type PinterestRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type PinterestAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_pin_id'
    | 'unexpected_response'

export type PinterestPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: PinterestRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: PinterestPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: PinterestAmbiguousFailureCode
      })

export type PinterestOperationFailure = PinterestPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type PinterestOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: PinterestOperationFailure }

export interface PinterestConnection {
    readonly accountId: string
    readonly username: string
    readonly boardId: string
    readonly boardName: string
}

export type PinterestMediaSource =
    | { readonly kind: 'image_url'; readonly url: string }
    | { readonly kind: 'multiple_image_urls'; readonly urls: readonly string[] }
    | {
          readonly kind: 'image_base64'
          readonly contentType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'
          readonly data: string
      }
    | { readonly kind: 'video_id'; readonly videoId: string }

export interface PublishPinterestPinInput {
    readonly accessToken: string
    readonly boardId: string
    readonly title: string
    readonly description?: string
    readonly link?: string
    readonly altText?: string
    readonly media: PinterestMediaSource
}

export interface VerifyPinterestConnectionInput {
    readonly accessToken: string
    readonly boardId: string
}

export interface PinterestPublisher {
    verifyConnection(
        input: VerifyPinterestConnectionInput
    ): Promise<PinterestOperationResult<PinterestConnection>>
    publishPin(input: PublishPinterestPinInput): Promise<PinterestPublishOutcome>
}

export type PinterestFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface PinterestPublisherOptions {
    readonly fetcher: PinterestFetcher
    readonly timeoutMs?: number
}
