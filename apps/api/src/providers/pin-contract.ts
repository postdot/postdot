import { pinFailure, type PinFailure, type PinFetcher, type PinRequest } from '@postdot/core'

import type { PublisherRuntime } from '../modules/publishers/runtime'
import type { ProviderRemovalTarget } from './removal-contract'

export type PinTarget = Omit<ProviderRemovalTarget, 'items'> & {
    readonly externalId: string
    readonly actionReference?: string | null
}

export interface PinContext {
    readonly publisher: PublisherRuntime
    readonly signal: AbortSignal
    readonly now: number
}

export interface ProviderPinSession {
    readonly fetcher?: PinFetcher
    readonly eligibility?: (fetcher: PinFetcher) => Promise<PinFailure | undefined>
    readonly read: (fetcher: PinFetcher) => Promise<boolean | PinFailure | undefined>
    readonly request: (
        pinned: boolean,
        fetcher: PinFetcher
    ) => PinRequest | PinFailure | boolean | Promise<PinRequest | PinFailure | boolean>
}

export interface ProviderToggle {
    readonly id: string
    readonly usesRepostReceipt?: boolean
    readonly recheckBeforeUndo?: boolean
    readonly canUndo?: boolean
    readonly metered?: boolean
    readonly missingScopeReason?: string
    readonly replacesPrevious?: boolean
    readonly hasScope?: (scopes: readonly string[]) => boolean
    readonly open: (
        target: PinTarget,
        context: PinContext
    ) => Promise<ProviderPinSession | PinFailure>
}

export interface ProviderPin extends ProviderToggle {
    readonly supportsRemotePin: true
}

export interface ProviderPostEngagement extends ProviderToggle {
    readonly supportsRemoteEngagement: true
}

export function reconnectToPin() {
    return pinFailure('reconnect_required', 'Reconnect the channel to pin posts')
}

export function invalidPinTarget() {
    return pinFailure('invalid_request', 'The recorded post or channel identifier is invalid')
}

export async function resolvePinToken(target: PinTarget, context: PinContext) {
    return (
        await context.publisher.credentialStore.resolvePublisherCredentialSecrets(
            target.projectId,
            target.credentialId
        )
    )?.accessToken
}
