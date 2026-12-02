import type { Timestamp } from './model'

export const publicationRemoteRemovalStates = ['running', 'removed', 'failed', 'ambiguous'] as const

export type PublicationRemoteRemovalState = (typeof publicationRemoteRemovalStates)[number]

export interface PublicationRemoteRemovalActor {
    readonly id: string
    readonly displayName: string
}

export interface PublicationRemoteRemoval {
    readonly state: PublicationRemoteRemovalState
    readonly removedAt: Timestamp | null
    readonly removedBy: PublicationRemoteRemovalActor | null
    readonly errorMessage: string | null
    readonly errorCode?: string | null
    readonly requiresReconnect: boolean
    readonly requestedAt: Timestamp | null
}

export type RemoteRemovalPermanentFailureCode =
    | 'authentication_required'
    | 'reconnect_required'
    | 'delete_permission_required'
    | 'forbidden'
    | 'removal_window_expired'
    | 'invalid_request'
    | 'unsupported'

export type RemoteRemovalRetryableFailureCode = 'rate_limited' | 'provider_unavailable'

export type RemoteRemovalAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'unexpected_response'

export type RemoteRemovalOutcome =
    | {
          readonly type: 'removed'
          readonly alreadyGone?: boolean
      }
    | {
          readonly type: 'permanent_failure'
          readonly code: RemoteRemovalPermanentFailureCode
          readonly errorMessage: string
      }
    | {
          readonly type: 'retryable_failure'
          readonly code: RemoteRemovalRetryableFailureCode
          readonly errorMessage: string
      }
    | {
          readonly type: 'ambiguous'
          readonly code: RemoteRemovalAmbiguousFailureCode
          readonly errorMessage: string
      }
