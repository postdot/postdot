import type { ExternalEffectOutcome } from '@postdot/core'

export const PIXELFED_PROVIDER = 'pixelfed' as const
export const PIXELFED_EXECUTION_CONTRACT_REVISION = 'photo-v1' as const
/**
 * Pixelfed caps a status caption per installation. The shipped profile uses
 * the common ceiling so a channel never composes a caption the server drops.
 */
export const PIXELFED_MAX_TEXT_LENGTH = 2_000 as const
/** Alternative text is stored on the media model, before the caption limit. */
export const PIXELFED_MAX_ALT_TEXT_LENGTH = 1_500 as const
export const PIXELFED_MAX_SPOILER_TEXT_LENGTH = 500 as const
/** A Pixelfed post carries one photo set: ten images, or one video. */
export const PIXELFED_MAX_MEDIA_ITEMS = 10 as const
export const PIXELFED_MAX_IMAGE_BYTES = 16 * 1024 * 1024
export const PIXELFED_MAX_VIDEO_BYTES = 128 * 1024 * 1024
export const PIXELFED_MAX_INSTANCE_URL_LENGTH = 2_048 as const
export const PIXELFED_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const PIXELFED_DEFAULT_TIMEOUT_MS = 30_000 as const
/**
 * A 128 MiB video upload over a slow link outlives the read timeout, so the
 * media request gets its own budget instead of failing at 30 seconds.
 */
export const PIXELFED_MEDIA_UPLOAD_TIMEOUT_MS = 180_000 as const
/**
 * `/api/v1/accounts/verify_credentials` returns the full account with fields
 * and emoji, which can exceed the shared 64 KiB outbound response limit.
 */
export const PIXELFED_MAX_RESPONSE_BYTES = 262_144 as const

export const pixelfedVisibilities = ['public', 'unlisted', 'private'] as const

/** The media types the shipped profile accepts for an upload. */
export const pixelfedMediaMimeTypes = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'video/mp4',
    'video/quicktime',
] as const

export type PixelfedVisibility = (typeof pixelfedVisibilities)[number]

export type PixelfedPermanentFailureCode =
    | 'invalid_input'
    | 'unauthorized'
    | 'forbidden'
    | 'invalid_content'
    | 'installation_not_found'

export type PixelfedRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type PixelfedAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_status_id'
    | 'missing_media_id'
    | 'unexpected_response'

export type PixelfedPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: PixelfedRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: PixelfedPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: PixelfedAmbiguousFailureCode
      })

export type PixelfedOperationFailure = PixelfedPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type PixelfedOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: PixelfedOperationFailure }

export interface PixelfedAccount {
    readonly accountId: string
    readonly handle: string
    readonly displayName: string
    readonly instanceUrl: string
}

export interface PixelfedMediaUploadInput {
    readonly instanceUrl: string
    readonly accessToken: string
    readonly contentType: string
    readonly size: number
    readonly filename: string
    readonly accessibilityText: string
    readonly stream: ReadableStream<Uint8Array>
}

export interface PixelfedMediaAttachment {
    readonly id: string
    readonly type: string
    readonly url: string
}

export type PixelfedMediaUploadOutcome =
    | {
          readonly type: 'uploaded'
          readonly remoteMediaId: string
          readonly remoteMediaUrl: string
      }
    | PixelfedOperationFailure

export interface PublishPixelfedStatusInput {
    readonly instanceUrl: string
    readonly accessToken: string
    readonly text: string
    readonly mediaIds: readonly string[]
    readonly visibility?: PixelfedVisibility
    readonly sensitive?: boolean
    readonly spoilerText?: string
}

export interface VerifyPixelfedConnectionInput {
    readonly instanceUrl: string
    readonly accessToken: string
}

export interface PixelfedPublisher {
    verifyAccount(
        input: VerifyPixelfedConnectionInput
    ): Promise<PixelfedOperationResult<PixelfedAccount>>
    uploadMedia(input: PixelfedMediaUploadInput): Promise<PixelfedMediaUploadOutcome>
    publishStatus(input: PublishPixelfedStatusInput): Promise<PixelfedPublishOutcome>
}

export type PixelfedFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface PixelfedPublisherOptions {
    readonly fetcher: PixelfedFetcher
    readonly timeoutMs?: number
    /** Upload budget for media bodies; defaults to PIXELFED_MEDIA_UPLOAD_TIMEOUT_MS. */
    readonly mediaUploadTimeoutMs?: number
}
