import type { ExternalEffectOutcome } from '@postdot/core'

export const MEDIUM_PROVIDER = 'medium' as const
export const MEDIUM_API_BASE_URL = 'https://api.medium.com/v1' as const
export const MEDIUM_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const MEDIUM_USER_AGENT = 'Postdot/0.1' as const
export const MEDIUM_MAX_TITLE_LENGTH = 100 as const
export const MEDIUM_MAX_CONTENT_LENGTH = 100_000 as const
export const MEDIUM_MAX_TAGS = 5 as const
export const MEDIUM_MAX_TAG_LENGTH = 50 as const
export const MEDIUM_MAX_CANONICAL_URL_LENGTH = 2_048 as const
export const MEDIUM_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const MEDIUM_MAX_ID_LENGTH = 128 as const
export const MEDIUM_DEFAULT_TIMEOUT_MS = 30_000 as const
/**
 * Medium user, publication, and post responses are small JSON documents.
 * Callers route requests through Postdot's outbound fetcher and must allow
 * at most this many response bytes.
 */
export const MEDIUM_MAX_RESPONSE_BYTES = 65_536 as const

export const mediumPublishStatuses = ['public', 'draft', 'unlisted'] as const

export type MediumPublishStatus = (typeof mediumPublishStatuses)[number]

export type MediumPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'
    | 'invalid_content'

export type MediumRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type MediumAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'

export type MediumPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: MediumRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: MediumPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: MediumAmbiguousFailureCode
      })

export type MediumOperationFailure = MediumPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type MediumOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: MediumOperationFailure }

export interface MediumUser {
    readonly id: string
    readonly username: string
    readonly name: string
    readonly url: string | null
}

export interface MediumPublication {
    readonly id: string
    readonly name: string
    readonly url: string | null
}

export interface MediumConnection {
    readonly accountId: string
    readonly username: string
    readonly name: string
    readonly url: string | null
    readonly publicationId: string | null
    readonly publicationName: string | null
    readonly publicationUrl: string | null
}

export interface PublishMediumPostInput {
    readonly accessToken: string
    readonly authorId: string
    readonly publicationId?: string
    readonly title: string
    readonly content: string
    readonly tags?: readonly string[]
    readonly canonicalUrl?: string
    readonly publishStatus?: MediumPublishStatus
    readonly notifyFollowers?: boolean
}

export interface VerifyMediumConnectionInput {
    readonly accessToken: string
    readonly publicationId?: string
}

export interface MediumPublisher {
    verifyConnection(
        input: VerifyMediumConnectionInput
    ): Promise<MediumOperationResult<MediumConnection>>
    publishPost(input: PublishMediumPostInput): Promise<MediumPublishOutcome>
}

export type MediumFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface MediumPublisherOptions {
    readonly fetcher: MediumFetcher
    readonly apiBaseUrl?: string
    readonly timeoutMs?: number
}
