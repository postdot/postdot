import type { ExternalEffectOutcome } from '@postdot/core'

export const MATRIX_PROVIDER = 'matrix' as const
export const MATRIX_EXECUTION_CONTRACT_REVISION = 'message-v1' as const
export const MATRIX_MAX_TEXT_LENGTH = 4_000 as const
export const MATRIX_MAX_ACCESS_TOKEN_LENGTH = 4_096 as const
export const MATRIX_MAX_ROOM_ID_LENGTH = 255 as const
export const MATRIX_MAX_HOMESERVER_URL_LENGTH = 2_048 as const
export const MATRIX_MAX_TRANSACTION_ID_LENGTH = 128 as const
export const MATRIX_DEFAULT_TIMEOUT_MS = 30_000 as const

export type MatrixPermanentFailureCode =
    | 'invalid_input'
    | 'authentication_required'
    | 'forbidden'
    | 'invalid_request'
    | 'not_found'

export type MatrixRetryableFailureCode = 'invalid_response' | 'rate_limited' | 'provider_failure'

export type MatrixAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'missing_event_id'
    | 'unexpected_response'

export type MatrixPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: MatrixRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: MatrixPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: MatrixAmbiguousFailureCode
      })

export type MatrixOperationFailure = MatrixPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type MatrixOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: MatrixOperationFailure }

export interface MatrixConnection {
    readonly accountId: string
    readonly username: string
    readonly homeserverUrl: string
    readonly roomId: string
    readonly roomName: string | null
}

export interface PublishMatrixMessageInput {
    readonly homeserverUrl: string
    readonly roomId: string
    readonly accessToken: string
    readonly text: string
    readonly transactionId?: string
}

export interface VerifyMatrixConnectionInput {
    readonly homeserverUrl: string
    readonly roomId: string
    readonly accessToken: string
}

export interface MatrixPublisher {
    verifyConnection(
        input: VerifyMatrixConnectionInput
    ): Promise<MatrixOperationResult<MatrixConnection>>
    publishMessage(input: PublishMatrixMessageInput): Promise<MatrixPublishOutcome>
}

export type MatrixFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface MatrixPublisherOptions {
    readonly fetcher: MatrixFetcher
    readonly timeoutMs?: number
}
