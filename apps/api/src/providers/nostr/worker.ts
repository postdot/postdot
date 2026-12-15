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

    let outcome: Awaited<ReturnType<NostrPublisher['publishNote']>>
    try {
        outcome = await createPublisher().publishNote({ privateKey, relays, text })
    } catch {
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

function toNostrDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/u.test(id) ? { type: 'account', id } : null
}
