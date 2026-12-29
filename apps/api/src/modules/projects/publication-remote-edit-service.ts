import type { RemoteEditContent, RemoteEditOutcome, RemoteEditRequest } from '@postdot/core'
import {
    createManualStore,
    createPublicationRemoteEditStore,
    createPublicationRemotePinStore,
    destinationIdentity,
    readChannelDestination,
    sameDestination,
    type DatabaseHandle,
} from '@postdot/db'

import { editFailure, isEditFailure, type EditTarget } from '../../providers/edit-contract'
import { providerEdit } from '../../providers/edit-registry'
import type { PublisherRuntime } from '../publishers/runtime'
import { effectFetcher } from '../workflow/providers/effect-fetcher'

const timeoutOutcome = {
    state: 'uncertain',
    code: 'provider_timeout',
    message: 'The edit timed out. Check the platform to see whether it applied the change',
} as const

export async function resolveEditResponse(
    request: RemoteEditRequest,
    response: Response
): Promise<RemoteEditOutcome> {
    if (response.ok && (await request.confirm(response))) return { state: 'updated' }
    if (response.status === 408 || response.status === 504) return timeoutOutcome
    if (response.ok || response.status < 400 || response.status >= 500) {
        return {
            state: 'uncertain',
            code: 'unexpected_response',
            message: 'The platform did not confirm the edit. Check the post there before retrying',
        }
    }
    const rejection = await request.rejection?.(response)
    if (rejection) return rejection
    switch (response.status) {
        case 401:
            return editFailure(
                'authentication_required',
                'Reconnect the channel before editing this post'
            )
        case 403:
            return editFailure(
                'forbidden',
                'The connected account does not have permission to edit this post'
            )
        case 404:
            return editFailure(
                'remote_post_not_found',
                'The platform could not find this post for the connected account'
            )
        case 429:
            return editFailure('rate_limited', 'The platform is limiting edits. Try again later')
        default:
            return editFailure(
                'invalid_content',
                'The platform rejected the edit. Check its content limits and whether the post is still editable'
            )
    }
}

export function createPublicationRemoteEditService(options: {
    database: DatabaseHandle
    publisher: PublisherRuntime
    onWorkScheduled?: () => void
    now?: () => number
    timeoutMs?: number
    fetcher?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
}) {
    const store = createPublicationRemoteEditStore(options.database)
    const pins = createPublicationRemotePinStore(options.database)
    const manual = createManualStore(options.database)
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
        if (!editor) return { kind: 'not_found' } as const
        const { publication, selectedTarget, selectedTargetProfile } = editor
        const execution = selectedTargetProfile?.profile.execution
        if (
            publication.state !== 'published' ||
            publication.deliveryMode !== 'automatic' ||
            !publication.externalId ||
            !selectedTarget ||
            (publication.remoteRemoval && publication.remoteRemoval.state !== 'failed')
        ) {
            return {
                kind: 'unsupported',
                message:
                    'Only published channel versions sent by Postdot can be edited on the platform',
            } as const
        }
        const adapter =
            execution?.kind === 'built_in' ? providerEdit(execution.contractId) : undefined
        if (!adapter)
            return {
                kind: 'unsupported',
                message:
                    'This platform does not allow published posts to be edited through Postdot',
            } as const
        // A channel version with several messages edits its first message, which holds the main content.
        const firstReceipt = editor.threadMessages?.find(message => message.position === 0)
        const source = {
            content: selectedTarget.content,
            externalId: firstReceipt?.externalId ?? publication.externalId,
        }
        const description = adapter.describe(source)
        if ('error' in description)
            return { kind: 'unsupported', message: description.error } as const
        return { kind: 'loaded', publication, adapter, source, description } as const
    }

    return {
        async describe(input: Address) {
            const loaded = await load(input)
            if (loaded.kind !== 'loaded') return loaded
            await store.recover(now())
            const latest = await store.readLatest(input.projectId, input.publicationId)
            // Said before anybody types; the platform is asked again when the edit is sent.
            const { once } = loaded.adapter
            if (once && (latest || now() >= (loaded.publication.publishedAt ?? 0) + once.withinMs))
                return { kind: 'unsupported', message: once.closed } as const
            return {
                kind: 'available',
                description: {
                    ...loaded.description,
                    content: { ...loaded.description.content, ...latest?.content },
                    revision: latest?.revision ?? null,
                    externalId: loaded.publication.externalId!,
                },
            } as const
        },
        async edit(
            input: Address & {
                requestId: string
                expectedExternalId: string
                expectedRevision: string | null
                content: RemoteEditContent
            }
        ) {
            await store.recover(now())
            await pins.recover(now())
            const loaded = await load(input)
            if (loaded.kind !== 'loaded') return loaded
            const { adapter, publication, source, description } = loaded
            // Serialize fields in capability order so equivalent requests replay idempotently.
            const entries = description.fields.flatMap(key =>
                input.content[key] === undefined ? [] : [[key, input.content[key]] as const]
            )
            if (!entries.length || entries.length !== Object.keys(input.content).length) {
                return {
                    kind: 'invalid_content',
                    message: 'Submit at least one editable field for this platform',
                } as const
            }
            const content: RemoteEditContent = Object.fromEntries(entries)
            if (description.fields.length === 1 && content.text === undefined) {
                return {
                    kind: 'invalid_content',
                    message: 'Enter the new text for this post',
                } as const
            }
            const limit = description.maxTextLength
            if (content.text !== undefined && limit !== undefined && content.text.length > limit) {
                return {
                    kind: 'invalid_content',
                    message: `Use at most ${limit} characters for this edit`,
                } as const
            }
            const timestamp = now()
            const claimed = await store.claim({
                ...input,
                content,
                now: timestamp,
                leaseExpiresAt: timestamp + leaseDurationMs,
            })
            if (claimed.kind !== 'claimed') return claimed

            const { edit, destination } = claimed
            const deadline = AbortSignal.timeout(timeoutMs)
            const ownership = new AbortController()
            const signal = AbortSignal.any([deadline, ownership.signal])
            // A late provider response can follow cancellation. Renew until the call settles.
            let renewing: Promise<void> | undefined
            const heartbeat = setInterval(() => {
                if (renewing) return
                const at = now()
                renewing = store
                    .renew(edit, at, at + leaseDurationMs)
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
            options.onWorkScheduled?.()
            const stillEligible = async () => {
                const current = await readChannelDestination(
                    options.database,
                    publication.projectId,
                    publication.channelId
                )
                return current !== null && sameDestination(destination, current)
            }

            let started = false
            async function complete(outcome: RemoteEditOutcome) {
                clearInterval(heartbeat)
                await renewing
                const finalized = await store.finalize(
                    edit,
                    now(),
                    // Nothing reached the platform before the effect started, so the edit failed.
                    !started
                        ? deadline.aborted
                            ? editFailure(
                                  'provider_timeout',
                                  'The edit timed out before reaching the platform. Try again'
                              )
                            : outcome
                        : deadline.aborted
                          ? timeoutOutcome
                          : ownership.signal.aborted
                            ? {
                                  state: 'uncertain',
                                  code: 'claim_lost',
                                  message:
                                      'The edit claim could not be renewed. Check the post on the platform',
                              }
                            : outcome
                )
                options.onWorkScheduled?.()
                return { kind: 'completed', outcome: finalized ?? timeoutOutcome } as const
            }

            // Claim first so a retry can still replay its original outcome after expiry.
            // A successful claim has already matched expectedRevision against the latest edit.
            const { once } = adapter
            if (
                once &&
                (input.expectedRevision !== null ||
                    now() >= (publication.publishedAt ?? 0) + once.withinMs)
            )
                return complete(editFailure('edit_window_closed', once.closed))

            let outcome: RemoteEditOutcome
            try {
                const connection = await options.publisher.publisherStore.getPublisherConnection(
                    publication.projectId,
                    publication.channelId,
                    input.subjectId
                )
                if (!connection || connection.state !== 'active') {
                    outcome = editFailure(
                        'reconnect_required',
                        'Reconnect the channel before editing this post'
                    )
                } else if (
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
                ) {
                    outcome = editFailure(
                        'destination_changed',
                        'The channel is connected to a different account. Edit the post on the platform'
                    )
                } else {
                    const target: EditTarget = {
                        ...source,
                        projectId: input.projectId,
                        publicationId: input.publicationId,
                        channelId: publication.channelId,
                        destinationId: destination.destinationId,
                        destinationType: destination.destinationType,
                        connectionId: connection.id,
                        credentialId: connection.credentialId,
                        externalAccountId: connection.externalAccountId,
                        endpointUrl: connection.endpointUrl,
                        externalUrl: publication.externalUrl,
                        scopes: connection.scopes,
                    }
                    const credentials = options.publisher.credentialStore
                    const prepared = adapter.prepareToken
                        ? await adapter.prepareToken(target, {
                              publisher: options.publisher,
                              signal,
                              now: now(),
                              stillEligible,
                          })
                        : await credentials.resolvePublisherCredentialSecrets(
                              target.projectId,
                              target.credentialId
                          )
                    if (!prepared?.accessToken) {
                        outcome = editFailure(
                            'reconnect_required',
                            'Reconnect the channel before editing this post'
                        )
                    } else {
                        const fetcher = effectFetcher(
                            signal,
                            options.fetcher ??
                                ('fetcher' in prepared ? prepared.fetcher : undefined) ??
                                fetch
                        )
                        const current = adapter.readCurrent
                            ? await adapter.readCurrent(target, prepared.accessToken, fetcher, {
                                  network: effectFetcher(signal, options.fetcher),
                                  now,
                              })
                            : undefined
                        const request = isEditFailure(current)
                            ? current
                            : adapter.prepareRequest(
                                  target,
                                  prepared.accessToken,
                                  content,
                                  current,
                                  now()
                              )
                        if ('state' in request) {
                            outcome = request
                        } else {
                            signal.throwIfAborted()
                            if (!(await store.start(edit, now()))) {
                                outcome = editFailure(
                                    'write_conflict',
                                    'The edit expired or the publication changed. Refresh before trying again'
                                )
                            } else if (!(await stillEligible())) {
                                outcome = editFailure(
                                    'destination_changed',
                                    'The channel is connected to a different account. Edit the post on the platform'
                                )
                            } else {
                                signal.throwIfAborted()
                                started = true
                                const form =
                                    request.body instanceof URLSearchParams ? request.body : null
                                const response = await fetcher(request.url, {
                                    method: request.method,
                                    headers: {
                                        ...(form ? {} : { 'content-type': 'application/json' }),
                                        ...request.headers,
                                    },
                                    body: form ?? JSON.stringify(request.body),
                                    redirect: 'manual',
                                })
                                outcome = await resolveEditResponse(request, response)
                                if (
                                    outcome.state === 'failed' &&
                                    outcome.code === 'authentication_required'
                                ) {
                                    await credentials.markPublisherCredentialReconnectRequired(
                                        target.projectId,
                                        target.credentialId
                                    )
                                }
                            }
                        }
                    }
                }
            } catch {
                outcome = started
                    ? {
                          state: 'uncertain',
                          code: 'network_failure',
                          message:
                              'The platform connection ended before confirming the edit. Check the post there',
                      }
                    : editFailure(
                          'preparation_failed',
                          'The channel could not be prepared for editing. Check its connection and try again'
                      )
            }
            return complete(outcome)
        },
    }
}

export type PublicationRemoteEditService = ReturnType<typeof createPublicationRemoteEditService>
