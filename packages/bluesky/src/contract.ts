import type { BlobRef } from '@atproto/api'
import type { ExternalEffectOutcome } from '@postdot/core'

import { BLUESKY_EDIT_SCOPE } from './edit-rules'
import { BLUESKY_ENGAGEMENT_SCOPES } from './engagement-scope'
import { BLUESKY_PIN_SCOPE } from './pin'

export const BLUESKY_PROVIDER = 'bluesky' as const
export const BLUESKY_IMAGE_EXECUTION_CONTRACT_REVISION = 'post-v1'
export const BLUESKY_VIDEO_EXECUTION_CONTRACT_REVISION = 'post-v2'
export const BLUESKY_EXECUTION_CONTRACT_REVISION = 'post-v3'
/** Threads plus an optional native quote (`app.bsky.embed.record`). */
export const BLUESKY_QUOTE_EXECUTION_CONTRACT_REVISION = 'post-v5'
/** Up to ten photos per message, sent as a gallery from the fifth. */
export const BLUESKY_GALLERY_EXECUTION_CONTRACT_REVISION = 'post-v6'
/** The versions that publish threads, and those that quote, oldest first. */
export const BLUESKY_THREAD_REVISIONS: readonly string[] = [
    'post-v4',
    BLUESKY_QUOTE_EXECUTION_CONTRACT_REVISION,
    BLUESKY_GALLERY_EXECUTION_CONTRACT_REVISION,
]
export const BLUESKY_QUOTE_REVISIONS: readonly string[] = [
    BLUESKY_QUOTE_EXECUTION_CONTRACT_REVISION,
    BLUESKY_GALLERY_EXECUTION_CONTRACT_REVISION,
]
export const BLUESKY_MAX_VIDEO_BYTES = 100_000_000
export const BLUESKY_MAX_VIDEO_DURATION_MS = 600_000
export const BLUESKY_VIDEO_SCOPES = [
    'blob:video/mp4',
    'rpc:com.atproto.repo.uploadBlob?aud=*',
    'rpc:app.bsky.video.getUploadLimits?aud=*',
] as const
/**
 * The minimum AT Protocol permissions required by Postdot's Bluesky adapter.
 *
 * `atproto` only authenticates the account. Publishing requires permission to
 * create `app.bsky.feed.post` records, and image posts additionally require
 * blob upload permission. Keep these granular instead of requesting the broad
 * transitional `transition:generic` scope.
 */
export const BLUESKY_DELETE_SCOPE = 'repo:app.bsky.feed.post?action=delete' as const
export const BLUESKY_IMAGE_SCOPES = [
    'atproto',
    'repo:app.bsky.feed.post?action=create',
    'blob:image/*',
] as const
export const BLUESKY_PRE_DELETE_REQUIRED_SCOPES = [
    ...BLUESKY_IMAGE_SCOPES,
    ...BLUESKY_VIDEO_SCOPES,
] as const
export const BLUESKY_PRE_PIN_REQUIRED_SCOPES = [
    ...BLUESKY_IMAGE_SCOPES,
    BLUESKY_DELETE_SCOPE,
    ...BLUESKY_VIDEO_SCOPES,
] as const
export const BLUESKY_PRE_ENGAGEMENT_REQUIRED_SCOPES = [
    ...BLUESKY_PRE_PIN_REQUIRED_SCOPES,
    BLUESKY_PIN_SCOPE,
] as const
export const BLUESKY_PRE_EDIT_REQUIRED_SCOPES = [
    ...BLUESKY_PRE_ENGAGEMENT_REQUIRED_SCOPES,
    ...BLUESKY_ENGAGEMENT_SCOPES,
] as const
export const BLUESKY_REQUIRED_SCOPES = [
    ...BLUESKY_PRE_EDIT_REQUIRED_SCOPES,
    BLUESKY_EDIT_SCOPE,
] as const
export const BLUESKY_MAX_GRAPHEMES = 300
export const BLUESKY_MAX_TEXT_LENGTH = 3_000
/**
 * What Bluesky asks apps to stop at. The gallery's own schema leaves room for twenty, and says
 * not to use it yet.
 */
export const BLUESKY_MAX_IMAGES = 10
/** What the `images` embed holds, and what the versions before `post-v6` accept. */
export const BLUESKY_EARLIER_MAX_IMAGES = 4
export const BLUESKY_MAX_IMAGE_BYTES = 2_000_000
export const BLUESKY_MAX_ALT_TEXT_LENGTH = 1_000

export type BlueskyDestination = {
    readonly type: 'account'
    readonly id: string
    readonly name: string | null
}

export type BlueskyPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'

export type BlueskyRetryableFailureCode = 'rate_limited' | 'conflict'

export type BlueskyAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_post_id'
    | 'unexpected_response'

export type BlueskyPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalCid?: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: BlueskyRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: BlueskyPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: BlueskyAmbiguousFailureCode
      })

export interface BlueskyPostContent {
    readonly quote?: { readonly uri: string; readonly cid: string }
    readonly reply?: {
        readonly root: { readonly uri: string; readonly cid: string }
        readonly parent: { readonly uri: string; readonly cid: string }
    }
    readonly external?: {
        readonly uri: string
        readonly title: string
        readonly description: string
    }
    readonly text: string
    readonly video?: {
        readonly blob: BlobRef
        readonly accessibilityText: string
        readonly width: number
        readonly height: number
    }
    readonly media: readonly {
        readonly contentType: 'image/jpeg' | 'image/png'
        readonly size: number
        readonly stream?: ReadableStream<Uint8Array>
        readonly accessibilityText: string
        /** Bluesky requires the shape of each picture of a gallery. */
        readonly width?: number | null
        readonly height?: number | null
        /** A previously uploaded AT Protocol blob, serialized by the adapter. */
        readonly remoteBlob?: BlobRef
    }[]
}

export type BlueskyMediaUploadedHandler = (input: {
    readonly index: number
    readonly blob: BlobRef
}) => void | Promise<void>

export type BlueskyFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>
