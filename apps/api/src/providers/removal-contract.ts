import type { restoreBlueskySession } from '@postdot/bluesky'
import type { RemoteRemovalOutcome } from '@postdot/core'

import type { PublisherRuntime } from '../modules/publishers/runtime'

export interface RemovalTargetItem {
    readonly externalId: string
    readonly threadPosition?: number
}

export interface ProviderRemovalTarget {
    readonly projectId: string
    readonly publicationId: string
    readonly channelId: string
    readonly connectionId: string
    readonly credentialId: string
    readonly externalAccountId: string
    readonly endpointUrl: string | null
    readonly scopes: readonly string[]
    readonly items: readonly RemovalTargetItem[]
    readonly externalUrl: string | null
}

export interface RemovalExecutionContext {
    readonly publisher: PublisherRuntime
    readonly signal: AbortSignal
    readonly now: number
    readonly stillEligible: () => Promise<boolean>
    readonly onEffectStart: () => Promise<boolean>
    readonly onItemRemoved?: (item: RemovalTargetItem) => Promise<void>
    readonly fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    readonly restoreBlueskySession?: typeof restoreBlueskySession
}

export interface ProviderRemovalEligibilityFailure {
    readonly code: 'reconnect_required' | 'invalid_request'
    readonly errorMessage: string
}

export interface ProviderRemoval {
    readonly id: string
    readonly supportsRemoteRemoval: true
    readonly checkEligibility?: (
        target: ProviderRemovalTarget
    ) => ProviderRemovalEligibilityFailure | null
    readonly removePublication: (
        target: ProviderRemovalTarget,
        context: RemovalExecutionContext
    ) => Promise<RemoteRemovalOutcome>
}
