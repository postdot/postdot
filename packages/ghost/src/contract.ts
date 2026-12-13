import type { ExternalEffectOutcome } from '@postdot/core'

export const GHOST_PROVIDER = 'ghost' as const
export const GHOST_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
export const GHOST_MAX_TITLE_LENGTH = 255 as const
export const GHOST_MAX_BODY_LENGTH = 1_000_000 as const
export const GHOST_MAX_IMAGES = 1 as const
export const GHOST_MAX_TAGS = 25 as const
export const GHOST_MAX_TAG_LENGTH = 191 as const
export const GHOST_MAX_EXCERPT_LENGTH = 1_000 as const
export const GHOST_MAX_SITE_URL_LENGTH = 2_048 as const
export const GHOST_DEFAULT_TIMEOUT_MS = 30_000 as const
export const GHOST_TOKEN_TTL_SECONDS = 300 as const

export const ghostPostStatuses = ['draft', 'published'] as const

export type GhostPostStatus = (typeof ghostPostStatuses)[number]

export type GhostPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'

export type GhostRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type GhostAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'

export type GhostPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: GhostRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: GhostPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: GhostAmbiguousFailureCode
      })

export type GhostOperationFailure = GhostPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type GhostOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: GhostOperationFailure }

export interface GhostSiteInfo {
    readonly title: string
    readonly url: string
}

export interface PublishGhostPostInput {
    readonly siteUrl: string
    readonly adminApiKey: string
    readonly title: string
    readonly bodyText: string
    readonly status?: GhostPostStatus
    readonly tags?: readonly string[]
    readonly featureImageUrl?: string
    readonly customExcerpt?: string
}

export interface VerifyGhostSiteInput {
    readonly siteUrl: string
    readonly adminApiKey: string
}

export interface GhostPublisher {
    verifySite(input: VerifyGhostSiteInput): Promise<GhostOperationResult<GhostSiteInfo>>
    publishPost(input: PublishGhostPostInput): Promise<GhostPublishOutcome>
}

export type GhostFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface GhostPublisherOptions {
    readonly fetcher?: GhostFetcher
    readonly timeoutMs?: number
    readonly now?: () => number
}
