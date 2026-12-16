import type { ExternalEffectOutcome } from '@postdot/core'
import type { PrivateDestinationRule, ResolveHostname } from '@postdot/custom-http'

export const NOSTR_PROVIDER = 'nostr' as const
export const NOSTR_EXECUTION_CONTRACT_REVISION = 'note-v1' as const

/**
 * Relays accept far longer notes, but the public relays most people select
 * reject payloads over roughly 4,000 characters and a note that silently fails
 * every relay is worse than a clear in-composer limit.
 */
export const NOSTR_MAX_NOTE_LENGTH = 4_000 as const
export const NOSTR_MAX_RELAY_COUNT = 10 as const
export const NOSTR_MAX_RELAY_URL_LENGTH = 2_048 as const
/** An `nsec1…` key is 63 characters; its hex form is 64. */
export const NOSTR_MAX_PRIVATE_KEY_LENGTH = 128 as const
/** Relays may pad replies with extra fields, but never this much. */
export const NOSTR_MAX_RELAY_MESSAGE_BYTES = 16_384 as const
export const NOSTR_EVENT_KIND_TEXT_NOTE = 1 as const
export const NOSTR_EVENT_KIND_METADATA = 0 as const
export const NOSTR_DEFAULT_TIMEOUT_MS = 10_000 as const
/** How long a verification waits for a kind-0 profile before settling for the npub. */
export const NOSTR_PROFILE_LOOKUP_TIMEOUT_MS = 2_500 as const
export const NOSTR_NOTE_VIEWER_ORIGIN = 'https://njump.me' as const

/**
 * Relays the connection dialog offers first. Every one is public and needs no
 * account, so a new Nostr channel publishes without any further setup.
 */
export const NOSTR_DEFAULT_RELAY_URLS = [
    'wss://relay.damus.io',
    'wss://nos.lol',
    'wss://relay.primal.net',
] as const

export type NostrPermanentFailureCode =
    | 'invalid_input'
    | 'invalid_private_key'
    | 'no_relays'
    | 'relay_rejected'

export type NostrRetryableFailureCode =
    | 'invalid_response'
    | 'network_failure'
    | 'provider_timeout'
    | 'rate_limited'
    | 'provider_failure'

export type NostrAmbiguousFailureCode =
    | 'network_failure'
    | 'provider_timeout'
    | 'provider_failure'
    | 'unexpected_response'

export type NostrPublishOutcome =
    | (Extract<ExternalEffectOutcome, { readonly type: 'published' }> & {
          readonly externalId: string
          readonly externalUrl?: string
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'retryable_failure' }> & {
          readonly code: NostrRetryableFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'permanent_failure' }> & {
          readonly code: NostrPermanentFailureCode
      })
    | (Extract<ExternalEffectOutcome, { readonly type: 'ambiguous' }> & {
          readonly code: NostrAmbiguousFailureCode
      })

export type NostrOperationFailure = NostrPublishOutcome extends infer Outcome
    ? Outcome extends { readonly type: 'published' }
        ? never
        : Outcome
    : never

export type NostrOperationResult<Value> =
    | { readonly kind: 'success'; readonly value: Value }
    | { readonly kind: 'failure'; readonly outcome: NostrOperationFailure }

/** A NIP-01 event exactly as it travels to a relay. */
export interface NostrEvent {
    readonly id: string
    readonly pubkey: string
    readonly created_at: number
    readonly kind: number
    readonly tags: readonly (readonly string[])[]
    readonly content: string
    readonly sig: string
}

export interface NostrAccount {
    /** 64-character lowercase hex public key. */
    readonly publicKey: string
    /** NIP-19 `npub1…` public key, the identity a relay and viewer show. */
    readonly npub: string
    /** `kind: 0` profile name when a relay returned one, otherwise the npub. */
    readonly displayName: string
    /** The relays that answered during verification. */
    readonly relays: readonly string[]
}

export interface PublishNostrNoteInput {
    readonly privateKey: string
    readonly relays: readonly string[]
    readonly text: string
    /**
     * The NIP-01 `created_at`, in whole seconds. It is part of the event id, so
     * the caller must derive it from something that survives a retry — the
     * publication's scheduled time, else when the execution first started.
     * This package never reads the clock for it: a fresh `now()` on a retry
     * would sign a second, different note that every relay already-holding
     * attempt one would store again.
     */
    readonly createdAt: number
    /** The enclosing effect's cancellation; the connect, the send and the reads honor it. */
    readonly signal?: AbortSignal
}

export interface VerifyNostrConnectionInput {
    readonly privateKey: string
    readonly relays: readonly string[]
    readonly signal?: AbortSignal
}

export interface NostrPublisher {
    verifyAccount(input: VerifyNostrConnectionInput): Promise<NostrOperationResult<NostrAccount>>
    publishNote(input: PublishNostrNoteInput): Promise<NostrPublishOutcome>
}

export interface NostrPublisherOptions {
    readonly timeoutMs?: number
    readonly profileLookupTimeoutMs?: number
    /**
     * Resolves a relay host so the destination rule applies to the address the
     * socket actually reaches, not only to the name that was typed. Defaults to
     * the DNS resolver; tests pin it.
     */
    readonly resolveHostname?: ResolveHostname
    /**
     * The operator's private-destination rules, the same list the outbound
     * HTTP fetchers receive. A relay on loopback or on the operator's own
     * network is only reachable when a rule matches its host, port and
     * scheme, which is how a self-hosted relay is opted into. Everything
     * else — a public relay — needs no rule, so the default is closed.
     */
    readonly privateDestinations?: readonly PrivateDestinationRule[]
}
