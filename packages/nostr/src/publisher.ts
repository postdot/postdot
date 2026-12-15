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

/** One readable sentence naming what every relay said, never key material. */
function aggregateMessage(outcome: 'rejected' | 'unanswered', parts: readonly string[]): string {
    const summary = parts.join('; ')
    const sentence =
        outcome === 'rejected'
            ? `The Nostr relays rejected this note: ${summary}`
            : `The Nostr relays did not answer: ${summary}`
    return sentence.length > MAX_AGGREGATE_MESSAGE_LENGTH
        ? `${sentence.slice(0, MAX_AGGREGATE_MESSAGE_LENGTH - 3)}...`
        : sentence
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
    const now = options.now ?? (() => Date.now())

    return {
        async verifyAccount(
            input: VerifyNostrConnectionInput
        ): Promise<NostrOperationResult<NostrAccount>> {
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

            const publicKey = nostrPublicKeyFromPrivateKey(privateKey)
            const npub = encodeNostrNpub(publicKey)
            const results = await Promise.all(
                relays.map(relay =>
                    lookupNostrRelayProfile(relay, publicKey, {
                        timeoutMs,
                        profileWaitMs: profileLookupTimeoutMs,
                        maxMessageBytes: NOSTR_MAX_RELAY_MESSAGE_BYTES,
                    })
                )
            )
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
            const createdAt =
                input.createdAt === undefined
                    ? Math.floor(now() / 1_000)
                    : Math.floor(input.createdAt)

            const event = createNostrTextNoteEvent({
                privateKey,
                text: input.text,
                createdAt,
                tags: [],
            })
            const results = await Promise.all(
                relays.map(relay =>
                    publishNostrEventToRelay(relay, event, {
                        timeoutMs,
                        maxMessageBytes: NOSTR_MAX_RELAY_MESSAGE_BYTES,
                    })
                )
            )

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
    const { privateKey, relays, ...rest } = input
    return createNostrPublisher(rest).verifyAccount({ privateKey, relays })
}

export function publishNostrNote(
    input: PublishNostrNoteInput & NostrPublisherOptions
): Promise<NostrPublishOutcome> {
    const { privateKey, relays, text, createdAt, ...rest } = input
    return createNostrPublisher(rest).publishNote({
        privateKey,
        relays,
        text,
        ...(createdAt === undefined ? {} : { createdAt }),
    })
}

/** The event kind a text note always uses, re-exported for callers that tag it. */
export const NOSTR_TEXT_NOTE_KIND = NOSTR_EVENT_KIND_TEXT_NOTE
