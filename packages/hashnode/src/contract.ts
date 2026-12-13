import type { ExternalEffectOutcome } from '@postdot/core'

export const HASHNODE_PROVIDER = 'hashnode' as const
export const HASHNODE_API_URL = 'https://gql-beta.hashnode.com' as const
export const HASHNODE_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const HASHNODE_MAX_TITLE_LENGTH = 255 as const
export const HASHNODE_MAX_SUBTITLE_LENGTH = 255 as const
export const HASHNODE_MAX_BODY_LENGTH = 1_000_000 as const
export const HASHNODE_MAX_IMAGES = 1 as const
export const HASHNODE_MAX_TAGS = 5 as const
export const HASHNODE_MAX_TAG_LENGTH = 50 as const
export const HASHNODE_MAX_TAG_SLUG_LENGTH = 100 as const
export const HASHNODE_MAX_ORIGINAL_URL_LENGTH = 2_048 as const
export const HASHNODE_MAX_HOST_LENGTH = 253 as const
export const HASHNODE_DEFAULT_TIMEOUT_MS = 30_000 as const

export type HashnodePermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'

export type HashnodeRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type HashnodeAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'

export type HashnodePublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: HashnodeRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: HashnodePermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: HashnodeAmbiguousFailureCode
      })

export type HashnodeOperationFailure = HashnodePublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type HashnodeOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: HashnodeOperationFailure }

export interface HashnodePublicationInfo {
    readonly publicationId: string
    readonly publicationHost: string
    readonly title: string
    readonly url: string
    readonly username: string
    readonly name: string
}

export interface HashnodeTagInput {
    readonly name: string
    readonly slug: string
}

export interface PublishHashnodePostInput {
    readonly accessToken: string
    readonly publicationId: string
    readonly title: string
    readonly contentMarkdown: string
    readonly subtitle?: string
    readonly tags?: readonly string[]
    readonly originalArticleUrl?: string
    readonly coverImageUrl?: string
}

export interface VerifyHashnodePublicationInput {
    readonly publicationHost: string
    readonly accessToken: string
}

export interface HashnodePublisher {
    verifyPublication(
        input: VerifyHashnodePublicationInput
    ): Promise<HashnodeOperationResult<HashnodePublicationInfo>>
    publishPost(input: PublishHashnodePostInput): Promise<HashnodePublishOutcome>
}

export type HashnodeFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface HashnodePublisherOptions {
    readonly fetcher: HashnodeFetcher
    readonly endpointUrl?: string
    readonly timeoutMs?: number
}
