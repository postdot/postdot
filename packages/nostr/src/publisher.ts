import {
    NOSTR_DEFAULT_TIMEOUT_MS,
    NOSTR_EVENT_KIND_TEXT_NOTE,
    NOSTR_MAX_NOTE_LENGTH,
    NOSTR_MAX_RELAY_MESSAGE_BYTES,
    NOSTR_NOTE_VIEWER_ORIGIN,
    NOSTR_PROFILE_LOOKUP_TIMEOUT_MS,
    type NostrAccount,
    type NostrOperationFailure,
    type NostrOperationResult,
    type NostrPublisher,
    type NostrPublisherOptions,
    type NostrPublishOutcome,
    type PublishNostrNoteInput,
    type VerifyNostrConnectionInput,
} from './contract'
import { createNostrTextNoteEvent } from './event'
import {
    encodeNostrNoteId,
    encodeNostrNpub,
    normalizeNostrPrivateKey,
    nostrPublicKeyFromPrivateKey,
    redactNostrSecrets,
} from './keys'
import { lookupNostrRelayProfile, publishNostrEventToRelay } from './relay-client'
import { checkNostrRelayDestination } from './relay-destination'
import { normalizeNostrRelayList } from './relay-url'

function operationSuccess<Value>(value: Value): NostrOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: NostrOperationFailure): NostrOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<NostrOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<NostrOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<NostrOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<NostrOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function normalizeTimeout(value: number, label: string): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError(`Nostr ${label} must be a positive safe integer`)
    }
    return value
}

const MAX_AGGREGATE_MESSAGE_LENGTH = 512

/** Every message this package emits stays readable in one UI row and one column. */
function truncateMessage(sentence: string): string {
    return sentence.length > MAX_AGGREGATE_MESSAGE_LENGTH
        ? `${sentence.slice(0, MAX_AGGREGATE_MESSAGE_LENGTH - 3)}...`
        : sentence
}

/** One readable sentence naming what every relay said, never key material. */
function aggregateMessage(outcome: 'rejected' | 'unanswered', parts: readonly string[]): string {
    const summary = parts.join('; ')
    const sentence =
        outcome === 'rejected'
            ? `The Nostr relays rejected this note: ${summary}`
            : `The Nostr relays did not answer: ${summary}`
    return truncateMessage(sentence)
}

function describeRelayFailure(part: {
    readonly kind: string
    readonly relay: string
    readonly detail?: string
    readonly reason?: string
}): string {
    if (part.kind === 'timeout') return `${part.relay} did not answer in time`
    if (part.kind === 'rejected') {
        const detail =
            part.detail === undefined || part.detail.length === 0 ? 'rejected' : part.detail
        return `${part.relay} answered ${detail}`
    }
    return `${part.relay} was unreachable`
}

export function createNostrPublisher(options: NostrPublisherOptions = {}): NostrPublisher {
    const timeoutMs = normalizeTimeout(options.timeoutMs ?? NOSTR_DEFAULT_TIMEOUT_MS, 'timeoutMs')
    const profileLookupTimeoutMs = normalizeTimeout(
        options.profileLookupTimeoutMs ?? NOSTR_PROFILE_LOOKUP_TIMEOUT_MS,
        'profileLookupTimeoutMs'
    )

    /**
     * A relay whose host resolves into the installation's own network is a
     * configuration error, exactly like a private address typed into the relay
     * list: the socket would reach an address the public relay rule forbids.
     * Loopback is judged the same way, so a development relay is reachable only
     * from an installation that opted into private destinations.
     */
    const refusedDestination = async (relays: readonly string[]): Promise<string | null> => {
        const verdicts = await Promise.all(
            relays.map(
                async relay =>
                    [
                        relay,
                        await checkNostrRelayDestination(relay, {
                            resolveHostname: options.resolveHostname,
                            allowPrivateDestinations: options.allowPrivateDestinations,
                        }),
                    ] as const
            )
        )
        const denied = verdicts.flatMap(([relay, verdict]) =>
            verdict.kind === 'denied'
                ? [`${relay} resolves to ${verdict.addresses.join(', ')}`]
                : []
        )
        if (denied.length === 0) return null
        return truncateMessage(
            `Configure one to ten wss relay addresses that resolve to a public address: ${denied.join('; ')}`
        )
    }

    return {
        async verifyAccount(
            input: VerifyNostrConnectionInput
        ): Promise<NostrOperationResult<NostrAccount>> {
            const signal = input.signal
            signal?.throwIfAborted()
            let privateKey: string
            try {
                privateKey = normalizeNostrPrivateKey(input.privateKey)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_private_key', 'The Nostr private key is invalid')
                )
            }
            let relays: readonly string[]
            try {
                relays = normalizeNostrRelayList(input.relays)
            } catch {
                return operationFailure(
                    permanentFailure('no_relays', 'Configure one to ten wss relay addresses')
                )
            }
            const refused = await refusedDestination(relays)
            if (refused !== null) return operationFailure(permanentFailure('no_relays', refused))
            // The destination gate awaits DNS; an abort during it must still stop here.
            signal?.throwIfAborted()

            const publicKey = nostrPublicKeyFromPrivateKey(privateKey)
            const npub = encodeNostrNpub(publicKey)
            const results = await Promise.all(
                relays.map(relay =>
                    lookupNostrRelayProfile(relay, publicKey, {
                        timeoutMs,
                        profileWaitMs: profileLookupTimeoutMs,
                        maxMessageBytes: NOSTR_MAX_RELAY_MESSAGE_BYTES,
                        ...(options.resolveHostname === undefined
                            ? {}
                            : { resolveHostname: options.resolveHostname }),
                        ...(options.allowPrivateDestinations === undefined
                            ? {}
                            : { allowPrivateDestinations: options.allowPrivateDestinations }),
                        ...(signal === undefined ? {} : { signal }),
                    })
                )
            )
            signal?.throwIfAborted()
            const reachable = results.filter(result => result.reachable)
            if (reachable.length === 0) {
                return operationFailure(
                    retryableFailure(
                        'provider_failure',
                        `The Nostr relays did not answer: ${relays.join(', ')}`
                    )
                )
            }
            const profileName = reachable.find(result => result.profileName !== null)?.profileName
            return operationSuccess({
                publicKey,
                npub,
                displayName: profileName ?? npub,
                relays: reachable.map(result => result.relay),
            })
        },

        async publishNote(input: PublishNostrNoteInput): Promise<NostrPublishOutcome> {
            const signal = input.signal
            signal?.throwIfAborted()
            let privateKey: string
            try {
                privateKey = normalizeNostrPrivateKey(input.privateKey)
            } catch {
                return permanentFailure('invalid_private_key', 'The Nostr private key is invalid')
            }
            let relays: readonly string[]
            try {
                relays = normalizeNostrRelayList(input.relays)
            } catch {
                return permanentFailure('no_relays', 'Configure one to ten wss relay addresses')
            }
            if (
                typeof input.text !== 'string' ||
                input.text.trim().length === 0 ||
                input.text.length > NOSTR_MAX_NOTE_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Nostr note text is invalid')
            }
            // `created_at` is part of the event id. Reading the clock here would
            // sign a different note on every retry, and a relay that already
            // stored the first attempt would store the second one too.
            if (!Number.isSafeInteger(input.createdAt) || input.createdAt < 0) {
                return permanentFailure('invalid_input', 'The Nostr note timestamp is invalid')
            }
            const refused = await refusedDestination(relays)
            if (refused !== null) return permanentFailure('no_relays', refused)
            // The destination gate awaits DNS; an abort during it must still stop here.
            signal?.throwIfAborted()

            const event = createNostrTextNoteEvent({
                privateKey,
                text: input.text,
                createdAt: input.createdAt,
                tags: [],
            })
            const results = await Promise.all(
                relays.map(relay =>
                    publishNostrEventToRelay(relay, event, {
                        timeoutMs,
                        maxMessageBytes: NOSTR_MAX_RELAY_MESSAGE_BYTES,
                        ...(signal === undefined ? {} : { signal }),
                        ...(options.resolveHostname === undefined
                            ? {}
                            : { resolveHostname: options.resolveHostname }),
                        ...(options.allowPrivateDestinations === undefined
                            ? {}
                            : { allowPrivateDestinations: options.allowPrivateDestinations }),
                    })
                )
            )
            if (results.some(result => result.kind === 'cancelled')) {
                // Only an aborted signal cancels a socket, so the caller sees
                // the abort rather than a verdict no relay gave.
                signal?.throwIfAborted()
                return retryableFailure(
                    'provider_failure',
                    'The Nostr note publication was cancelled'
                )
            }

            const secrets = [input.privateKey, privateKey]
            const accepted = results.filter(result => result.kind === 'published')
            if (accepted.length > 0) {
                return {
                    type: 'published',
                    externalId: event.id,
                    externalUrl: `${NOSTR_NOTE_VIEWER_ORIGIN}/${encodeNostrNoteId(event.id)}`,
                }
            }

            const failures = results.filter(result => result.kind !== 'published')
            const parts = failures.map(result => describeRelayFailure(result))
            const message = (outcome: 'rejected' | 'unanswered') =>
                redactNostrSecrets(aggregateMessage(outcome, parts), secrets)

            const everyRelayRefusedThisNote = failures.every(
                result =>
                    result.kind === 'rejected' &&
                    (result.reason === 'invalid' ||
                        result.reason === 'blocked' ||
                        result.reason === 'pow')
            )
            if (everyRelayRefusedThisNote) {
                return permanentFailure('relay_rejected', message('rejected'))
            }
            if (
                failures.some(
                    result => result.kind === 'rejected' && result.reason === 'rate_limited'
                )
            ) {
                return retryableFailure('rate_limited', message('rejected'))
            }
            if (failures.some(result => result.kind === 'timeout')) {
                return retryableFailure('provider_timeout', message('unanswered'))
            }
            if (failures.some(result => result.kind === 'unreachable')) {
                return retryableFailure('network_failure', message('unanswered'))
            }
            return retryableFailure('provider_failure', message('rejected'))
        },
    }
}

export function verifyNostrConnection(
    input: VerifyNostrConnectionInput & NostrPublisherOptions
): Promise<NostrOperationResult<NostrAccount>> {
    const { privateKey, relays, signal, ...rest } = input
    return createNostrPublisher(rest).verifyAccount({
        privateKey,
        relays,
        ...(signal === undefined ? {} : { signal }),
    })
}

export function publishNostrNote(
    input: PublishNostrNoteInput & NostrPublisherOptions
): Promise<NostrPublishOutcome> {
    const { privateKey, relays, text, createdAt, signal, ...rest } = input
    return createNostrPublisher(rest).publishNote({
        privateKey,
        relays,
        text,
        createdAt,
        ...(signal === undefined ? {} : { signal }),
    })
}

/** The event kind a text note always uses, re-exported for callers that tag it. */
export const NOSTR_TEXT_NOTE_KIND = NOSTR_EVENT_KIND_TEXT_NOTE
