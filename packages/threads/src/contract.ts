import type { ExternalEffectOutcome } from '@postdot/core'

export const THREADS_PROVIDER = 'threads' as const
export const THREADS_API_BASE_URL = 'https://graph.threads.net/v1.0' as const
export const THREADS_EXECUTION_CONTRACT_REVISION = 'post-v1' as const
/** Threads posts carry at most 500 characters of text. */
export const THREADS_MAX_TEXT_LENGTH = 500 as const
export const THREADS_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const THREADS_MAX_MEDIA_URL_LENGTH = 4_096 as const
export const THREADS_MAX_ALT_TEXT_LENGTH = 1_000 as const
export const THREADS_MAX_MEDIA_ITEMS = 20 as const
/** A carousel needs at least two items. */
export const THREADS_MIN_CAROUSEL_ITEMS = 2 as const
export const THREADS_MAX_IMAGE_BYTES = 8_000_000 as const
export const THREADS_MAX_VIDEO_BYTES = 250_000_000 as const
export const THREADS_DEFAULT_TIMEOUT_MS = 30_000 as const
export const THREADS_DEFAULT_POLL_INTERVAL_MS = 5_000 as const
/**
 * Poll budget for `publishPost`: 180 attempts at 5 seconds is 15 minutes,
 * long enough for a video container to finish processing. The worker does
 * not poll in a loop; it checkpoints the container and defers instead.
 */
export const THREADS_DEFAULT_MAX_POLL_ATTEMPTS = 180 as const
/**
 * Threads Graph responses are small envelopes. Callers route requests
 * through Postdot's outbound fetcher with this response byte limit.
 */
export const THREADS_MAX_RESPONSE_BYTES = 65_536 as const

export type ThreadsPermanentFailureCode =
    | 'invalid_input'
    | 'unauthorized'
    | 'forbidden'
    | 'invalid_content'
    | 'not_found'

export type ThreadsRetryableFailureCode =
    | 'invalid_response'
    | 'rate_limited'
    | 'provider_failure'
    | 'container_not_ready'

export type ThreadsAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_container_id'
    | 'missing_post_id'
    | 'unexpected_response'

export type ThreadsPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: ThreadsRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: ThreadsPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: ThreadsAmbiguousFailureCode
      })

export type ThreadsOperationFailure = ThreadsPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type ThreadsOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: ThreadsOperationFailure }

/** Who may reply to a Threads post, spelled as the Threads API spells it. */
export type ThreadsReplyControl =
    | 'EVERYONE'
    | 'ACCOUNTS_YOU_FOLLOW'
    | 'MENTIONED_ONLY'
    | 'PARENT'
    | 'FOLLOWED_BY_AUTHOR'

export type ThreadsMediaKind = 'image' | 'video'

export interface ThreadsMediaInput {
    readonly kind: ThreadsMediaKind
    /** Public HTTPS URL of Postdot-owned media. This package never fetches it. */
    readonly url: string
    readonly altText?: string
}

export interface ThreadsConnection {
    readonly accountId: string
    readonly username: string
    readonly name: string | null
    readonly profilePictureUrl: string | null
}

export interface PublishThreadsPostInput {
    readonly userId: string
    readonly accessToken: string
    readonly text?: string
    readonly media?: readonly ThreadsMediaInput[]
    readonly replyControl?: ThreadsReplyControl
}

export interface VerifyThreadsConnectionInput {
    readonly accessToken: string
}

export interface ThreadsContainer {
    readonly containerId: string
}

export type ThreadsContainerStatus = 'in_progress' | 'finished' | 'error' | 'expired'

export interface ThreadsContainerState {
    readonly containerId: string
    readonly status: ThreadsContainerStatus
}

export interface ThreadsPublisher {
    verifyConnection(
        input: VerifyThreadsConnectionInput
    ): Promise<ThreadsOperationResult<ThreadsConnection>>
    publishPost(input: PublishThreadsPostInput): Promise<ThreadsPublishOutcome>
    createContainer(input: {
        readonly userId: string
        readonly accessToken: string
        readonly mediaType: 'TEXT' | 'IMAGE' | 'VIDEO' | 'CAROUSEL'
        readonly text?: string
        readonly imageUrl?: string
        readonly videoUrl?: string
        readonly altText?: string
        readonly children?: readonly string[]
        readonly isCarouselItem?: boolean
        readonly replyControl?: ThreadsReplyControl
    }): Promise<ThreadsOperationResult<ThreadsContainer>>
    readContainerStatus(input: {
        readonly accessToken: string
        readonly containerId: string
    }): Promise<ThreadsOperationResult<ThreadsContainerState>>
    publishContainer(input: {
        readonly userId: string
        readonly accessToken: string
        readonly containerId: string
    }): Promise<ThreadsPublishOutcome>
}

export type ThreadsFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface ThreadsPublisherOptions {
    readonly fetcher: ThreadsFetcher
    readonly timeoutMs?: number
    /** Delay between container readiness polls. Tests inject a no-op. */
    readonly pollIntervalMs?: number
    readonly maxPollAttempts?: number
    readonly sleep?: (ms: number) => Promise<void>
    readonly signal?: AbortSignal
    readonly apiBaseUrl?: string
}
