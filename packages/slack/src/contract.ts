import type { ExternalEffectOutcome } from '@postdot/core'

export const SLACK_PROVIDER = 'slack' as const
export const SLACK_API_BASE_URL = 'https://slack.com/api' as const
export const SLACK_EXECUTION_CONTRACT_REVISION = 'message-v1' as const
export const SLACK_MAX_TEXT_LENGTH = 4_000 as const
export const SLACK_MAX_BOT_TOKEN_LENGTH = 4_096 as const
export const SLACK_MAX_CHANNEL_ID_LENGTH = 64 as const
export const SLACK_DEFAULT_TIMEOUT_MS = 30_000 as const

export type SlackPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'

export type SlackRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type SlackAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_message_id'
    | 'unexpected_response'

export type SlackPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: SlackRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: SlackPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: SlackAmbiguousFailureCode
      })

export type SlackOperationFailure = SlackPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type SlackOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: SlackOperationFailure }

export interface SlackConnection {
    readonly accountId: string
    readonly botId: string | null
    readonly username: string
    readonly teamName: string | null
    readonly teamId: string | null
    readonly teamUrl: string | null
    readonly channelId: string
    readonly channelName: string | null
}

export interface PublishSlackMessageInput {
    readonly botToken: string
    readonly channelId: string
    readonly text: string
    readonly unfurlLinks?: boolean
    readonly unfurlMedia?: boolean
    readonly teamUrl?: string
    readonly apiBaseUrl?: string
}

export interface VerifySlackConnectionInput {
    readonly botToken: string
    readonly channelId: string
    readonly apiBaseUrl?: string
}

export interface SlackPublisher {
    verifyConnection(
        input: VerifySlackConnectionInput
    ): Promise<SlackOperationResult<SlackConnection>>
    publishMessage(input: PublishSlackMessageInput): Promise<SlackPublishOutcome>
}

export type SlackFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface SlackPublisherOptions {
    readonly fetcher: SlackFetcher
    readonly apiBaseUrl?: string
    readonly timeoutMs?: number
}
