import type { ExternalEffectOutcome } from '@postdot/core'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    NOSTR_PROVIDER,
    createNostrPublisher,
    normalizeNostrPrivateKey,
    normalizeNostrRelayList,
    parseNostrRelayList,
    readNostrTextContent,
    type NostrPublisher,
    type NostrPublisherOptions,
} from '@postdot/nostr'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface NostrProviderAdapterOptions {
    readonly createPublisher?: () => NostrPublisher
    /** Relays are sockets, so the adapter owns their policy instead of a fetcher. */
    readonly publisherOptions?: NostrPublisherOptions
}

export function createNostrProviderAdapter(
    options: NostrProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: NOSTR_PROVIDER,
        contractId: NOSTR_PROVIDER,
        revision: 'note-v1',
        execute: input =>
            executeNostrPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() => createNostrPublisher(options.publisherOptions ?? {})),
            }),
    }
}

async function executeNostrPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => NostrPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toNostrDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Nostr publication destination is unavailable')
    }

    const relays = readNostrRelays(target.endpointUrl)
    if (relays === null) {
        return permanentFailure('The Nostr relay addresses are unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Nostr text notes do not support media through Postdot yet')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Nostr publisher credential is unavailable')
    }
    let privateKey: string
    try {
        privateKey = normalizeNostrPrivateKey(secrets.accessToken)
    } catch {
        return permanentFailure('The Nostr publisher credential is unavailable')
    }

    const text = readNostrTextContent(target.content)
    if (text === null) {
        return permanentFailure('The execution revision does not contain Nostr note text')
    }

    // The event id hashes `created_at`, and a relay answers the same id with a
    // `duplicate:` no-op instead of storing a second note. So the timestamp has
    // to survive the retry: the publication's scheduled time is the note's own
    // time, and when it has none the pinned execution's first attempt is.
    // Reading the clock here would sign a different note on every attempt and
    // publish it to every relay that already held the first one.
    const createdAt = nostrCreatedAt(target)

    await execution.assertActive?.()

    let outcome: Awaited<ReturnType<NostrPublisher['publishNote']>>
    try {
        outcome = await createPublisher().publishNote({
            privateKey,
            relays,
            text,
            createdAt,
            ...(execution.signal === undefined ? {} : { signal: execution.signal }),
        })
    } catch (error) {
        // A cancelled effect is not an unknown outcome. The executor owns the
        // cancellation and records it, so inventing an ambiguous publication
        // here would send a note nobody cancelled to review. Any other throw
        // did cross the durable boundary and stays ambiguous.
        if (isNostrCancellation(error, execution.signal)) throw error
        return ambiguousFailure('The Nostr note publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'invalid_private_key') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readNostrRelays(endpointUrl: string | null): readonly string[] | null {
    if (endpointUrl === null) return null
    try {
        return normalizeNostrRelayList(parseNostrRelayList(endpointUrl))
    } catch {
        return null
    }
}

/**
 * How old a pinned `created_at` may be before a relay refuses it: NIP-22 lets a
 * relay bound the past and the future, and every public relay does. Keeping the
 * publication's own time is what makes a retry the same note; keeping it past
 * that window only makes every relay reject the same note forever.
 */
const NOSTR_CREATED_AT_MAX_AGE_MS = 24 * 60 * 60 * 1_000
const NOSTR_CREATED_AT_MAX_SKEW_MS = 10 * 60 * 1_000

function nostrCreatedAt(target: PublisherExecutionTarget): number {
    const scheduledAt = target.scheduledAt
    const startedAt = target.executionStartedAt
    const withinRelayWindow =
        scheduledAt !== null &&
        scheduledAt >= startedAt - NOSTR_CREATED_AT_MAX_AGE_MS &&
        scheduledAt <= startedAt + NOSTR_CREATED_AT_MAX_SKEW_MS
    return Math.floor((withinRelayWindow ? scheduledAt : startedAt) / 1_000)
}

/**
 * A cancellation reaches a publisher as the abort signal's own reason, so the
 * signal is the authority: a worker that turned it into an outcome would report
 * a note as possibly published when it never left the process.
 */
function isNostrCancellation(error: unknown, signal: AbortSignal | undefined): boolean {
    if (signal?.aborted === true) return true
    return error instanceof Error && error.name === 'AbortError'
}

function toNostrDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/u.test(id) ? { type: 'account', id } : null
}
