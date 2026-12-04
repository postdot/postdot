import {
    pinFailure,
    pinPermissionDenied,
    type PinFetcher,
    type PinRequest,
    type RemotePinOutcome,
} from '@postdot/core'
import {
    createManualStore,
    createPublicationRemotePinStore,
    destinationIdentity,
    readChannelDestination,
    sameDestination,
    verifyPublishedDestination,
    type ChannelDestinationIdentity,
    type DatabaseHandle,
} from '@postdot/db'

import { reconnectToPin, type ProviderToggle } from '../../providers/pin-contract'
import { providerPin } from '../../providers/pin-registry'
import type { PublisherRuntime } from '../publishers/runtime'
import { effectFetcher } from '../workflow/providers/effect-fetcher'

function pinFetcher(signal: AbortSignal, transport?: PinFetcher) {
    return effectFetcher(
        signal,
        transport &&
            ((input, init) =>
                transport(input instanceof Request ? input.url : input.toString(), init))
    )
}

export async function resolvePinResponse(
    request: PinRequest,
    response: Response,
    desired: boolean,
    action: 'pin' | 'like' | 'repost' = 'pin'
): Promise<RemotePinOutcome> {
    if (response.ok) {
        const pinned = await request.observe(response)
        if (pinned === desired)
            return {
                state: 'updated',
                pinned,
                ...(request.reference ? { reference: request.reference() } : {}),
            }
        if (pinned !== undefined)
            return {
                ...pinFailure(`${action}_not_applied`, 'The platform reported a different state'),
                pinned,
            }
    }
    if (response.status === 408 || response.status === 504) return platformTimeout()
    if (response.status < 400 || response.status >= 500)
        return {
            state: 'uncertain',
            code: 'unexpected_response',
            message: 'The platform did not confirm the change. Check the post there',
        }
    const rejection = await request.reject?.(response)
    if (rejection) return rejection
    switch (response.status) {
        case 401:
            return pinFailure(
                'authentication_required',
                'Reconnect the channel to enable this action'
            )
        case 403:
            return action === 'pin'
                ? pinPermissionDenied('The connected account needs permission to pin posts')
                : pinFailure(
                      'permission_required',
                      'The connected account needs permission for this action'
                  )
        case 404:
            return pinFailure('remote_post_not_found', 'The platform could not find this post')
        case 429:
            return pinFailure('rate_limited', 'The platform is limiting requests. Try again later')
        default:
            return pinFailure(`${action}_rejected`, 'The platform rejected the change')
    }
}

function platformTimeout(): RemotePinOutcome {
    return {
        state: 'uncertain',
        code: 'provider_timeout',
        message: 'The request timed out. Check the post on the platform',
    } as const
}

export function createPublicationRemotePinService(options: {
    database: DatabaseHandle
    publisher: PublisherRuntime
    onWorkScheduled?: () => void
    now?: () => number
    timeoutMs?: number
    fetcher?: PinFetcher
    action?: 'pin' | 'like' | 'repost'
    findAdapter?: (contractId: string) => ProviderToggle | undefined
}) {
    const { database, publisher, action = 'pin', findAdapter = providerPin } = options
    const timeoutOutcome = platformTimeout()
    const unsupported = pinFailure('unsupported', 'This action is unavailable on the platform')
    const changed = pinFailure(
        'destination_changed',
        'The channel is connected to a different account. Manage the post on the platform'
    )
    const conflict = pinFailure(
        'write_conflict',
        'The publication changed or another platform action is running. Refresh and try again'
    )

    const store = createPublicationRemotePinStore(database, action)
    const manual = createManualStore(database)
    const now = options.now ?? Date.now
    const timeoutMs = options.timeoutMs ?? 30_000
    const leaseDurationMs = Math.max(60_000, timeoutMs * 2)

    type Address = { projectId: string; publicationId: string; subjectId: string }

    async function load(input: Address) {
        const editor = await manual.getPublicationEditorState(
            input.projectId,
            input.publicationId,
            input.subjectId
        )
        if (!editor) return null
        const { publication, selectedTargetProfile } = editor
        const execution = selectedTargetProfile?.profile.execution
        const externalId = publication.externalId
        const adapter =
            publication.state === 'published' &&
            publication.deliveryMode === 'automatic' &&
            externalId &&
            (!publication.remoteRemoval || publication.remoteRemoval.state === 'failed') &&
            execution?.kind === 'built_in'
                ? findAdapter(execution.contractId)
                : undefined
        return {
            publication,
            adapter,
            externalId,
            firstId:
                editor.threadMessages?.find(message => message.position === 0)?.externalId ??
                externalId,
        }
    }

    async function open(
        input: Address,
        adapter: ProviderToggle,
        channelId: string,
        firstId: string,
        externalUrl: string | null,
        destination: ChannelDestinationIdentity,
        signal: AbortSignal,
        actionReference?: string | null
    ) {
        const connection = await publisher.publisherStore.getPublisherConnection(
            input.projectId,
            channelId,
            input.subjectId
        )
        if (!connection || connection.state !== 'active') return reconnectToPin()
        if (
            connection.providerId !== adapter.id ||
            !sameDestination(
                destination,
                destinationIdentity({
                    providerId: connection.providerId,
                    externalAccountId: connection.externalAccountId,
                    externalAccountName: connection.externalAccountName,
                    destinationType: connection.destination?.type ?? null,
                    destinationId: connection.destination?.id ?? null,
                    destinationName: connection.destination?.name ?? null,
                    endpointUrl: connection.endpointUrl,
                })
            )
        )
            return changed
        if (adapter.hasScope && !adapter.hasScope(connection.scopes))
            return adapter.missingScopeReason
                ? pinFailure(
                      adapter.missingScopeReason,
                      'This action requires an approved provider application'
                  )
                : reconnectToPin()
        return adapter.open(
            {
                projectId: input.projectId,
                publicationId: input.publicationId,
                channelId,
                connectionId: connection.id,
                credentialId: connection.credentialId,
                destinationId: destination.destinationId,
                destinationType: destination.destinationType,
                externalAccountId: connection.externalAccountId,
                endpointUrl: connection.endpointUrl,
                externalId: firstId,
                externalUrl,
                scopes: connection.scopes,
                actionReference,
            },
            { publisher, signal, now: now() }
        )
    }

    return {
        async describe(input: Address, reconcile: boolean) {
            const loaded = await load(input)
            if (!loaded) return null
            const { adapter, externalId, firstId, publication } = loaded
            const result = async (reason?: string) => ({
                ...(await store.readLatest(input.projectId, input.publicationId)),
                externalId,
                replacesPrevious: adapter?.replacesPrevious ?? false,
                canUndo: adapter?.canUndo !== false,
                metered: adapter?.metered === true,
                reason: reason ?? null,
            })
            if (await store.hasUncertainWrite(input.projectId, input.publicationId))
                return result('platform_review_required')
            if (publication.remoteRemoval && publication.remoteRemoval.state !== 'failed')
                return result(conflict.code)
            if (!adapter || !firstId) return result(unsupported.code)
            const verified = await verifyPublishedDestination(
                database,
                input.projectId,
                input.publicationId,
                publication.channelId
            )
            if (!verified.ok) return result(changed.code)
            const destination = verified.destination
            if (!destination) return result(reconnectToPin().code)
            const connection = await publisher.publisherStore.getPublisherConnection(
                input.projectId,
                publication.channelId,
                input.subjectId
            )
            if (!connection || connection.state !== 'active') return result(reconnectToPin().code)
            if (adapter.hasScope && !adapter.hasScope(connection.scopes))
                return result(adapter.missingScopeReason ?? reconnectToPin().code)
            if (adapter.usesRepostReceipt) {
                const receipt = await store.readActionReceipt(input.projectId, input.publicationId)
                if (receipt.uncertain && !receipt.reference)
                    return result('previous_repost_uncertain')
            }
            if (!reconcile) return result()
            const receipt = adapter.recheckBeforeUndo
                ? await store.readActionReceipt(input.projectId, input.publicationId)
                : undefined
            const latest = await store.readLatest(input.projectId, input.publicationId)
            const signal = AbortSignal.timeout(Math.min(timeoutMs, 5000))
            try {
                const session = await open(
                    input,
                    adapter,
                    publication.channelId,
                    firstId,
                    publication.externalUrl,
                    destination,
                    signal,
                    receipt?.reference
                )
                if ('state' in session) return result(session.code)
                const fetcher = pinFetcher(signal, options.fetcher ?? session.fetcher)
                const eligibility = await session.eligibility?.(fetcher)
                if (eligibility) return result(eligibility.code)
                let pinned = await session.read(fetcher)
                if (pinned === false && latest.pinned && adapter.recheckBeforeUndo) {
                    if (receipt?.reference) return result()
                    pinned = await session.read(fetcher)
                }
                if (typeof pinned === 'object') return result(pinned.code)
                if (pinned !== undefined && pinned !== latest.pinned) {
                    await store.reconcile({
                        ...input,
                        channelId: publication.channelId,
                        destination,
                        revision: latest.revision,
                        pinned,
                        now: now(),
                    })
                }
            } catch {
                // A failed observation leaves the last confirmed state available.
            }
            return result()
        },

        async pin(
            input: Address & {
                requestId: string
                expectedExternalId: string
                expectedRevision: string | null
                pinned: boolean
            }
        ) {
            await store.recover(now())
            const loaded = await load(input)
            if (!loaded) return { kind: 'not_found' } as const
            const { adapter, firstId, publication } = loaded
            if (publication.remoteRemoval && publication.remoteRemoval.state !== 'failed')
                return { kind: 'write_conflict' } as const
            if (!adapter || !firstId) return { kind: 'unsupported' } as const
            const timestamp = now()
            const claimed = await store.claim({
                ...input,
                now: timestamp,
                leaseExpiresAt: timestamp + leaseDurationMs,
            })
            if (claimed.kind !== 'claimed') return claimed

            const { pin, destination } = claimed
            const deadline = AbortSignal.timeout(timeoutMs)
            const ownership = new AbortController()
            const signal = AbortSignal.any([deadline, ownership.signal])
            let renewing: Promise<void> | undefined
            const heartbeat = setInterval(() => {
                if (renewing) return
                const at = now()
                renewing = store
                    .renew(pin, at, at + leaseDurationMs)
                    .then(active => {
                        if (!active) ownership.abort()
                    })
                    .catch(() => {
                        ownership.abort()
                    })
                    .finally(() => {
                        renewing = undefined
                    })
            }, 15_000)
            heartbeat.unref()

            let started = false
            async function execute(): Promise<RemotePinOutcome> {
                if (!input.pinned && adapter!.canUndo === false)
                    return pinFailure(
                        'undo_unsupported',
                        'This action cannot be undone through the platform API'
                    )
                const receipt =
                    adapter!.usesRepostReceipt || adapter!.recheckBeforeUndo
                        ? await store.readActionReceipt(input.projectId, input.publicationId)
                        : undefined
                if (receipt?.uncertain && !receipt.reference)
                    return {
                        state: 'uncertain',
                        code: 'previous_repost_uncertain',
                        message: 'Check the platform for the previous repost',
                    }
                const session = await open(
                    input,
                    adapter!,
                    publication.channelId,
                    firstId!,
                    publication.externalUrl,
                    destination,
                    signal,
                    receipt?.reference
                )
                if ('state' in session) return session
                const fetcher = pinFetcher(signal, options.fetcher ?? session.fetcher)
                const eligibility = await session.eligibility?.(fetcher)
                if (eligibility) return eligibility
                // Reading first keeps retries idempotent and avoids platforms that reject a
                // repeated pin; an unreadable state falls through to the request.
                let current = await session.read(fetcher).catch(() => undefined)
                const recheckUndo = !input.pinned && adapter!.recheckBeforeUndo
                if (recheckUndo && current === false)
                    current = await session.read(fetcher).catch(() => undefined)
                if (typeof current === 'object') return current
                const undoFromReceipt = recheckUndo && Boolean(receipt?.reference)
                const request =
                    current === input.pinned && !undoFromReceipt
                        ? current
                        : await session.request(input.pinned, fetcher)
                if (typeof request !== 'boolean' && 'state' in request) return request

                async function stillEligible() {
                    const current = await readChannelDestination(
                        database,
                        input.projectId,
                        publication.channelId
                    )
                    return current !== null && sameDestination(destination, current)
                }

                signal.throwIfAborted()
                if (!(await stillEligible())) return changed
                if (typeof request === 'boolean') return { state: 'updated', pinned: request }
                if (!(await store.start(pin, now()))) return conflict
                if (!(await stillEligible())) return changed

                signal.throwIfAborted()
                started = true
                const response = await fetcher(request.url, {
                    method: request.method,
                    headers: {
                        ...(request.body ? { 'content-type': 'application/json' } : {}),
                        ...request.headers,
                    },
                    body: request.body ? JSON.stringify(request.body) : undefined,
                    redirect: 'manual',
                })
                return resolvePinResponse(request, response, input.pinned, action)
            }
            let outcome: RemotePinOutcome
            try {
                options.onWorkScheduled?.()
                outcome = await execute()
            } catch {
                outcome = started
                    ? {
                          state: 'uncertain',
                          code: 'network_failure',
                          message:
                              'The connection ended before confirmation. Check the post on the platform',
                      }
                    : pinFailure(
                          'preparation_failed',
                          'The channel could not be prepared. Check its connection and try again'
                      )
            } finally {
                clearInterval(heartbeat)
                await renewing
            }
            if (deadline.aborted)
                outcome = started
                    ? timeoutOutcome
                    : pinFailure(
                          'provider_timeout',
                          'The request timed out before reaching the platform. Try again'
                      )
            if (ownership.signal.aborted)
                outcome = started
                    ? {
                          state: 'uncertain',
                          code: 'claim_lost',
                          message: 'The request lost its claim. Check the post on the platform',
                      }
                    : conflict
            const finalized = await store.finalize(
                pin,
                now(),
                outcome,
                adapter.replacesPrevious === true
            )
            options.onWorkScheduled?.()
            return {
                kind: 'completed',
                outcome: finalized ?? (started ? timeoutOutcome : conflict),
            } as const
        },
    }
}

export type PublicationRemotePinService = ReturnType<typeof createPublicationRemotePinService>
