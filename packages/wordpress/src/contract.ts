import type { ExternalEffectOutcome } from '@postdot/core'

export const WORDPRESS_PROVIDER = 'wordpress' as const
export const WORDPRESS_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const WORDPRESS_MAX_TITLE_LENGTH = 255 as const
export const WORDPRESS_MAX_BODY_LENGTH = 1_000_000 as const
export const WORDPRESS_MAX_EXCERPT_LENGTH = 1_000 as const
export const WORDPRESS_MAX_SLUG_LENGTH = 255 as const
export const WORDPRESS_MAX_SITE_URL_LENGTH = 2_048 as const
export const WORDPRESS_MAX_USERNAME_LENGTH = 255 as const
export const WORDPRESS_MAX_APPLICATION_PASSWORD_LENGTH = 4_096 as const
export const WORDPRESS_DEFAULT_TIMEOUT_MS = 30_000 as const

export const wordpressPostStatuses = ['draft', 'publish'] as const

export type WordPressPostStatus = (typeof wordpressPostStatuses)[number]

export type WordPressPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'
    | 'site_unreachable'

export type WordPressRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type WordPressAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'

export type WordPressPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: WordPressRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: WordPressPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: WordPressAmbiguousFailureCode
      })

export type WordPressOperationFailure = WordPressPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type WordPressOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: WordPressOperationFailure }

export interface WordPressSiteInfo {
    readonly userId: string
    readonly name: string
    readonly slug: string
    readonly siteName: string
    readonly siteUrl: string
}

export interface PublishWordPressPostInput {
    readonly siteUrl: string
    readonly username: string
    readonly applicationPassword: string
    readonly title: string
    readonly bodyText: string
    readonly status?: WordPressPostStatus
    readonly excerpt?: string
    readonly slug?: string
}

export interface VerifyWordPressSiteInput {
    readonly siteUrl: string
    readonly username: string
    readonly applicationPassword: string
}

export interface WordPressPublisher {
    verifySite(
        input: VerifyWordPressSiteInput
    ): Promise<WordPressOperationResult<WordPressSiteInfo>>
    publishPost(input: PublishWordPressPostInput): Promise<WordPressPublishOutcome>
}

export type WordPressFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface WordPressPublisherOptions {
    readonly fetcher: WordPressFetcher
    readonly timeoutMs?: number
}
