import type { ExternalEffectOutcome } from '@postdot/core'

export const DISCOURSE_PROVIDER = 'discourse' as const
export const DISCOURSE_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const DISCOURSE_MAX_TITLE_LENGTH = 255 as const
export const DISCOURSE_MAX_BODY_LENGTH = 32_000 as const
export const DISCOURSE_MAX_SITE_URL_LENGTH = 2_048 as const
export const DISCOURSE_MAX_API_USERNAME_LENGTH = 255 as const
export const DISCOURSE_MAX_API_KEY_LENGTH = 4_096 as const
export const DISCOURSE_DEFAULT_TIMEOUT_MS = 30_000 as const
/**
 * `POST /posts.json` echoes both the submitted `raw` Markdown and the cooked
 * HTML, so publish responses exceed the shared 64 KiB outbound response
 * limit on long posts. Discourse callers must allow up to this many
 * response bytes.
 */
export const DISCOURSE_MAX_RESPONSE_BYTES = 262_144 as const

export type DiscoursePermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'
    | 'not_found'

export type DiscourseRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type DiscourseAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'

export type DiscoursePublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: DiscourseRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: DiscoursePermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: DiscourseAmbiguousFailureCode
      })

export type DiscourseOperationFailure = DiscoursePublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type DiscourseOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: DiscourseOperationFailure }

export interface DiscourseConnection {
    readonly accountId: string
    readonly username: string
    readonly siteUrl: string
    readonly categoryId: number | null
    readonly categoryName: string | null
}

export interface PublishDiscoursePostInput {
    readonly siteUrl: string
    readonly apiUsername: string
    readonly apiKey: string
    readonly title: string
    readonly bodyText: string
    readonly categoryId?: number
}

export interface VerifyDiscourseConnectionInput {
    readonly siteUrl: string
    readonly apiUsername: string
    readonly apiKey: string
    readonly categoryId?: number
}

export interface DiscoursePublisher {
    verifyConnection(
        input: VerifyDiscourseConnectionInput
    ): Promise<DiscourseOperationResult<DiscourseConnection>>
    publishPost(input: PublishDiscoursePostInput): Promise<DiscoursePublishOutcome>
}

export type DiscourseFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface DiscoursePublisherOptions {
    readonly fetcher: DiscourseFetcher
    readonly timeoutMs?: number
}
