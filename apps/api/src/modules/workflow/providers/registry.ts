import type { ChannelExecutionContract, ExternalEffectOutcome, GifReference } from '@postdot/core'
import type { PublicationThreadPort } from '@postdot/db'
import type {
    CompleteProviderMediaDeliveryInput,
    FailProviderMediaDeliveryInput,
    MediaAssetStore,
    PublisherCredentialSecrets,
    PublisherCredentialRefreshContext,
    PublisherExecutionTarget,
    ProviderMediaDelivery,
    RecordProviderMediaDeliveryRemoteIdInput,
    ReplacePublisherCredentialTokensInput,
    ReplacePublisherCredentialTokensResult,
    ReserveProviderMediaDeliveryInput,
    RetryProviderMediaDeliveryInput,
    StartProviderMediaDeliveryInput,
} from '@postdot/db'

import type { ThreadMessageContext } from './thread'

export type BuiltInExecutionContract = Extract<
    ChannelExecutionContract,
    { readonly kind: 'built_in' }
>

export type ProviderMediaContentStore = Pick<MediaAssetStore, 'openRepresentationContent'>

export interface PublisherCredentialExecutionPort {
    withPublisherCredentialRefresh<T>(
        projectId: string,
        credentialId: string,
        operation: (context: PublisherCredentialRefreshContext | null) => Promise<T>,
        signal?: AbortSignal
    ): Promise<T>
    /** Providers that require stored grant verification fail closed when unavailable. */
    getPublisherCredential?(
        projectId: string,
        credentialId: string
    ): Promise<{ readonly scopes: readonly string[] } | null>
    resolvePublisherCredentialSecrets(
        projectId: string,
        credentialId: string
    ): Promise<PublisherCredentialSecrets | null>
    replacePublisherCredentialTokens(
        input: ReplacePublisherCredentialTokensInput
    ): Promise<ReplacePublisherCredentialTokensResult>
    markPublisherCredentialReconnectRequired(
        projectId: string,
        credentialId: string
    ): Promise<unknown>
}

export interface ProviderMediaDeliveryPort {
    reserve(input: ReserveProviderMediaDeliveryInput): Promise<ProviderMediaDelivery>
    start(input: StartProviderMediaDeliveryInput): Promise<ProviderMediaDelivery | null>
    recordRemoteMediaId(
        input: RecordProviderMediaDeliveryRemoteIdInput
    ): Promise<ProviderMediaDelivery | null>
    complete(input: CompleteProviderMediaDeliveryInput): Promise<ProviderMediaDelivery | null>
    fail(input: FailProviderMediaDeliveryInput): Promise<ProviderMediaDelivery | null>
    retry(input: RetryProviderMediaDeliveryInput): Promise<ProviderMediaDelivery | null>
}

/**
 * A provider GIF downloaded for this publish attempt. It is held in memory and handed to the
 * platform's media upload; no file is written and nothing is stored as a media asset.
 */
export interface ProviderGifInput {
    readonly reference: GifReference
    readonly bytes: Uint8Array
    readonly contentType: string
    readonly filename: string
    readonly accessibilityText: string
}

export interface BuiltInProviderExecutionInput {
    readonly claimToken?: string
    readonly threadStore?: PublicationThreadPort
    readonly threadMessage?: ThreadMessageContext
    readonly signal?: AbortSignal
    readonly assertActive?: () => Promise<void>
    readonly target: PublisherExecutionTarget
    /** Present only on a channel that opted in and whose platform accepts an uploaded file. */
    readonly gif?: ProviderGifInput
    /**
     * Records that the GIF was left out after all, so the publication result can say why. The
     * adapter publishes the rest of the post either way.
     */
    readonly reportGifOmission?: (
        reason: 'reupload_failed' | 'attachment_conflict'
    ) => Promise<void>
    readonly now: number
    readonly credentials: PublisherCredentialExecutionPort
    readonly media?: ProviderMediaContentStore
    readonly resolveMediaUrl?: (
        media: PublisherExecutionTarget['media'][number],
        context: { readonly projectId: string }
    ) => string | null | Promise<string | null>
    readonly providerMediaGroupDeliveryStore?: ProviderMediaDeliveryPort
    readonly providerMediaDeliveryStore: ProviderMediaDeliveryPort
}

export interface BuiltInProviderAdapter {
    readonly providerId: string
    readonly contractId: string
    readonly revision: string
    /**
     * Keep the external receipt out of the immutable audit journal when the
     * provider's API terms only allow it on mutable delivery records.
     */
    readonly omitExternalReceiptInAudit?: boolean
    execute(input: BuiltInProviderExecutionInput): Promise<ExternalEffectOutcome>
}

export interface BuiltInProviderRegistry {
    resolve(input: {
        readonly providerId: string
        readonly kind: string
        readonly execution: ChannelExecutionContract
    }): BuiltInProviderAdapter | null
    omitsExternalReceiptInAudit?(providerId: string): boolean
}

function identityKey(contractId: string, revision: string): string {
    return `${contractId}\u0000${revision}`
}

export function createBuiltInProviderRegistry(
    adapters: readonly BuiltInProviderAdapter[]
): BuiltInProviderRegistry {
    const adaptersByIdentity = new Map<string, BuiltInProviderAdapter>()
    const providersOmittingExternalReceipt = new Set<string>()

    for (const adapter of adapters) {
        if (adapter.providerId.trim().length === 0) {
            throw new Error('Built-in provider adapters require a provider ID')
        }
        if (adapter.contractId.trim().length === 0 || adapter.revision.trim().length === 0) {
            throw new Error('Built-in provider adapters require a contract identity and revision')
        }
        const key = identityKey(adapter.contractId, adapter.revision)
        if (adaptersByIdentity.has(key)) {
            throw new Error(
                `Duplicate built-in provider execution contract: ${adapter.contractId}@${adapter.revision}`
            )
        }
        adaptersByIdentity.set(key, adapter)
        if (adapter.omitExternalReceiptInAudit === true) {
            providersOmittingExternalReceipt.add(adapter.providerId)
        }
    }

    return {
        resolve(input) {
            if (input.execution.kind !== 'built_in') return null

            const adapter = adaptersByIdentity.get(
                identityKey(input.execution.contractId, input.execution.revision)
            )
            if (adapter === undefined) return null
            if (adapter.providerId !== input.providerId || adapter.providerId !== input.kind) {
                return null
            }
            return adapter
        },
        omitsExternalReceiptInAudit(providerId) {
            return providersOmittingExternalReceipt.has(providerId)
        },
    }
}
