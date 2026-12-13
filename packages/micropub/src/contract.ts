import type { ExternalEffectOutcome } from '@postdot/core'

export const MICROPUB_PROVIDER = 'micropub' as const
export const MICROPUB_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const MICROPUB_MAX_TITLE_LENGTH = 255 as const
export const MICROPUB_MAX_BODY_LENGTH = 32_000 as const
export const MICROPUB_MAX_ENDPOINT_URL_LENGTH = 2_048 as const
export const MICROPUB_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const MICROPUB_DEFAULT_TIMEOUT_MS = 30_000 as const
/**
 * A Micropub configuration response can list many syndication targets, so it
 * can exceed the shared 64 KiB outbound response limit. Micropub callers must
 * allow up to this many response bytes.
 */
export const MICROPUB_MAX_RESPONSE_BYTES = 262_144 as const

export type MicropubPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'
    | 'not_found'

export type MicropubRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type MicropubAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_location'
    | 'unexpected_response'

export type MicropubPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: MicropubRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: MicropubPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: MicropubAmbiguousFailureCode
      })

export type MicropubOperationFailure = MicropubPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type MicropubOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: MicropubOperationFailure }

export interface MicropubConnection {
    readonly accountId: string
    readonly endpointUrl: string
}

export interface PublishMicropubPostInput {
    readonly endpointUrl: string
    readonly accessToken: string
    readonly title?: string | null
    readonly bodyText: string
}

export interface VerifyMicropubConnectionInput {
    readonly endpointUrl: string
    readonly accessToken: string
}

export interface MicropubPublisher {
    verifyConnection(
        input: VerifyMicropubConnectionInput
    ): Promise<MicropubOperationResult<MicropubConnection>>
    publishPost(input: PublishMicropubPostInput): Promise<MicropubPublishOutcome>
}

export type MicropubFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface MicropubPublisherOptions {
    readonly fetcher: MicropubFetcher
    readonly timeoutMs?: number
}
