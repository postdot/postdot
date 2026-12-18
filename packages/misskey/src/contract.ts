import type { ExternalEffectOutcome } from '@postdot/core'

import type { MisskeyPollInput } from './poll'

export const MISSKEY_PROVIDER = 'misskey' as const
export const MISSKEY_EXECUTION_CONTRACT_REVISION = 'note-v1' as const
export const MISSKEY_MAX_TEXT_LENGTH = 3_000 as const
export const MISSKEY_MAX_CW_LENGTH = 100 as const
export const MISSKEY_MAX_SITE_URL_LENGTH = 2_048 as const
export const MISSKEY_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const MISSKEY_DEFAULT_TIMEOUT_MS = 30_000 as const
/**
 * `/api/i` returns the full detailed account including pinned notes, which
 * exceeds the shared 64 KiB outbound response limit for ordinary accounts.
 * Misskey callers must allow up to this many response bytes.
 */
export const MISSKEY_MAX_RESPONSE_BYTES = 262_144 as const

export const misskeyVisibilities = ['public', 'home', 'followers'] as const

export type MisskeyVisibility = (typeof misskeyVisibilities)[number]

export type MisskeyPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'
    | 'site_not_found'

export type MisskeyRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type MisskeyAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_note_id'
    | 'unexpected_response'

export type MisskeyPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: MisskeyRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: MisskeyPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: MisskeyAmbiguousFailureCode
      })

export type MisskeyOperationFailure = MisskeyPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type MisskeyOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: MisskeyOperationFailure }

export interface MisskeyAccount {
    readonly accountId: string
    readonly handle: string
    readonly displayName: string
    readonly siteUrl: string
}

export interface PublishMisskeyNoteInput {
    readonly siteUrl: string
    readonly accessToken: string
    readonly text: string
    readonly visibility?: MisskeyVisibility
    readonly cw?: string
    readonly localOnly?: boolean
    readonly poll?: MisskeyPollInput
}

export interface VerifyMisskeyConnectionInput {
    readonly siteUrl: string
    readonly accessToken: string
}

export interface MisskeyPublisher {
    verifyAccount(
        input: VerifyMisskeyConnectionInput
    ): Promise<MisskeyOperationResult<MisskeyAccount>>
    publishNote(input: PublishMisskeyNoteInput): Promise<MisskeyPublishOutcome>
}

export type MisskeyFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface MisskeyPublisherOptions {
    readonly fetcher: MisskeyFetcher
    readonly timeoutMs?: number
}
