import type { PublicationRemoteRemoval, RemoteRemovalOutcome } from '@postdot/core'
import { createCustomHttpTransport, type CustomHttpTransport } from '@postdot/custom-http'
import {
    createManualStore,
    createPublicationRemoteEditStore,
    createPublicationRemotePinStore,
    createPublicationRemoteRemovalStore,
    destinationIdentity,
    readChannelDestination,
    sameDestination,
    type DatabaseHandle,
} from '@postdot/db'

import { createCustomHttpRemoval } from '../../providers/custom-http/removal'
import { providerRemoval } from '../../providers/removal-registry'
import type { PublisherRuntime } from '../publishers/runtime'

const DEFAULT_LEASE_DURATION_MS = 60_000
const DEFAULT_EFFECT_TIMEOUT_MS = 30_000

export type RemoteRemovalServiceResult =
    | { readonly kind: 'not_found' }
    | { readonly kind: 'project_inactive' }
    | { readonly kind: 'forbidden' }
    | { readonly kind: 'not_published'; readonly state: string }
    | { readonly kind: 'unsupported'; readonly message: string }
    | { readonly kind: 'in_progress' }
    | { readonly kind: 'platform_review_required' }
    | { readonly kind: 'external_id_mismatch' }
    | { readonly kind: 'missing_external_id' }
    | { readonly kind: 'destination_changed' }
    | {
          readonly kind: 'completed'
          readonly remoteRemoval: PublicationRemoteRemoval
          readonly alreadyGone: boolean
      }

export interface PublicationRemoteRemovalServiceOptions {
    readonly database: DatabaseHandle
    readonly customHttpTransport?: CustomHttpTransport
    readonly publisher: PublisherRuntime
    readonly now?: () => number
    readonly leaseDurationMs?: number
    readonly timeoutMs?: number
    readonly fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
    readonly onWorkScheduled?: () => void
}

export function createPublicationRemoteRemovalService(
    options: PublicationRemoteRemovalServiceOptions
) {
    const store = createPublicationRemoteRemovalStore(options.database)
    const remoteEdits = createPublicationRemoteEditStore(options.database)
    const remotePins = createPublicationRemotePinStore(options.database)
    const manualStore = createManualStore(options.database)
    const customHttpTransport = options.customHttpTransport ?? createCustomHttpTransport()
    const now = options.now ?? Date.now
    const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS
    const timeoutMs = options.timeoutMs ?? DEFAULT_EFFECT_TIMEOUT_MS

    return {
        recoverExpiredClaims: () => store.recoverExpiredClaims(now()),

        async removeFromPlatform(input: {
            readonly projectId: string
            readonly publicationId: string
            readonly subjectId: string
            readonly actorRole: 'owner' | 'editor'
            readonly expectedExternalId?: string
        }): Promise<RemoteRemovalServiceResult> {
            // Check provider support before claiming so unsupported channels fail cleanly.
            const editor = await manualStore.getPublicationEditorState(
                input.projectId,
                input.publicationId,
                input.subjectId
            )
            if (!editor) return { kind: 'not_found' }

            const execution = editor.profile.profile.execution
            if (editor.publication.deliveryMode !== 'automatic') {
                // Postdot only vouches for platform identifiers it recorded while sending.
                return {
                    kind: 'unsupported',
                    message:
                        'This channel version was published by hand; delete it on the platform directly',
                }
            }
            const removalAdapter =
                execution.kind === 'built_in'
                    ? providerRemoval(execution.contractId)
                    : execution.kind === 'declarative_http' && execution.retraction !== undefined
                      ? createCustomHttpRemoval(execution, customHttpTransport)
                      : undefined
            if (!removalAdapter) {
                return {
                    kind: 'unsupported',
                    message:
                        'This platform does not support removing published posts from Postdot yet',
                }
            }

            await remoteEdits.recover(now())
            await remotePins.recover(now())
            const claimToken = crypto.randomUUID()
            const claimed = await store.claimRemoval({
                projectId: input.projectId,
                publicationId: input.publicationId,
                subjectId: input.subjectId,
                actorRole: input.actorRole,
                claimToken,
                now: now(),
                leaseDurationMs,
                expectedExternalId: input.expectedExternalId,
                acceptsPublicationId: removalAdapter.acceptsPublicationId,
            })

            switch (claimed.kind) {
                case 'not_found':
                case 'project_inactive':
                case 'forbidden':
                case 'not_published':
                case 'in_progress':
                case 'platform_review_required':
                case 'external_id_mismatch':
                case 'missing_external_id':
                case 'destination_changed':
                    return claimed
                case 'already_removed':
                    return {
                        kind: 'completed',
                        remoteRemoval: claimed.remoteRemoval,
                        alreadyGone: true,
                    }
                case 'claimed':
                    break
            }

            const { claim } = claimed
            let outcome: RemoteRemovalOutcome

            try {
                const connected = await options.publisher.publisherStore.getPublisherConnection(
                    claim.projectId,
                    claim.channelId,
                    input.subjectId
                )
                if (
                    !connected ||
                    connected.state !== 'active' ||
                    connected.providerId !== removalAdapter.id
                ) {
                    outcome = {
                        type: 'permanent_failure',
                        code: 'reconnect_required',
                        errorMessage:
                            'Reconnect this channel before removing the published post from the platform',
                    }
                } else if (
                    claim.destination === null ||
                    !sameDestination(
                        claim.destination,
                        destinationIdentity({
                            providerId: connected.providerId,
                            externalAccountId: connected.externalAccountId,
                            externalAccountName: connected.externalAccountName,
                            destinationType: connected.destination?.type ?? null,
                            destinationId: connected.destination?.id ?? null,
                            destinationName: connected.destination?.name ?? null,
                            endpointUrl: connected.endpointUrl,
                        })
                    )
                ) {
                    // The channel was reconnected while this removal was being claimed.
                    outcome = {
                        type: 'permanent_failure',
                        code: 'invalid_request',
                        errorMessage:
                            'This channel is now connected to a different account than the one that published this post',
                    }
                } else {
                    const target = {
                        projectId: claim.projectId,
                        publicationId: claim.publicationId,
                        channelId: claim.channelId,
                        connectionId: connected.id,
                        credentialId: connected.credentialId,
                        externalAccountId: connected.externalAccountId,
                        endpointUrl: connected.endpointUrl,
                        destinationId: claim.destination.destinationId,
                        destinationType: claim.destination.destinationType,
                        publishedAt: claim.publishedAt,
                        scopes: connected.scopes,
                        authentication: connected.authentication,
                        items: claim.items,
                        externalUrl: claim.externalUrl,
                    }
                    const eligibilityFailure =
                        removalAdapter.checkEligibility?.(target, now()) ?? null
                    if (eligibilityFailure) {
                        outcome = {
                            type: 'permanent_failure',
                            code: eligibilityFailure.code,
                            errorMessage: eligibilityFailure.errorMessage,
                        }
                    } else {
                        const controller = new AbortController()
                        const timer = setTimeout(
                            () => controller.abort(new DOMException('Timeout', 'TimeoutError')),
                            timeoutMs
                        )
                        const destination = claim.destination
                        async function stillEligible() {
                            const current = await readChannelDestination(
                                options.database,
                                claim.projectId,
                                claim.channelId
                            )
                            return (
                                current !== null &&
                                sameDestination(destination, current) &&
                                (await store.isClaimActive(
                                    claim.projectId,
                                    claim.publicationId,
                                    claim.claimToken,
                                    now()
                                ))
                            )
                        }
                        try {
                            outcome = await removalAdapter.removePublication(target, {
                                publisher: options.publisher,
                                signal: controller.signal,
                                now: now(),
                                stillEligible,
                                onEffectStart: async () =>
                                    (await stillEligible()) &&
                                    store.startExternalEffect(
                                        claim.projectId,
                                        claim.publicationId,
                                        claim.claimToken,
                                        now()
                                    ),
                                onItemRemoved: async item => {
                                    const matched = claim.items.find(
                                        candidate => candidate.externalId === item.externalId
                                    )
                                    if (
                                        matched?.executionRevisionId &&
                                        matched.threadPosition !== undefined
                                    ) {
                                        await store.markThreadMessageRemoved({
                                            projectId: claim.projectId,
                                            executionRevisionId: matched.executionRevisionId,
                                            position: matched.threadPosition,
                                            removedAt: now(),
                                        })
                                    }
                                },
                                fetcher: options.fetcher,
                            })
                        } finally {
                            clearTimeout(timer)
                        }
                    }
                }
            } catch {
                outcome = {
                    type: 'ambiguous',
                    code: 'provider_failure',
                    errorMessage: 'The platform removal did not return a definitive outcome',
                }
            }

            const finalized = await store.finalizeRemoval({
                projectId: claim.projectId,
                publicationId: claim.publicationId,
                claimToken: claim.claimToken,
                actorId: claim.actorId,
                now: now(),
                outcome,
            })

            options.onWorkScheduled?.()

            if (!finalized) {
                return { kind: 'in_progress' }
            }

            return {
                kind: 'completed',
                remoteRemoval: finalized,
                alreadyGone: outcome.type === 'removed' && Boolean(outcome.alreadyGone),
            }
        },
    }
}

export type PublicationRemoteRemovalService = ReturnType<
    typeof createPublicationRemoteRemovalService
>
