import { schnorr } from '@noble/curves/secp256k1.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import { NOSTR_EVENT_KIND_TEXT_NOTE, type NostrEvent } from './contract'
import { normalizeNostrPrivateKey, nostrPublicKeyFromPrivateKey, nostrSha256Hex } from './keys'

export interface NostrEventTemplate {
    readonly pubkey: string
    readonly created_at: number
    readonly kind: number
    readonly tags: readonly (readonly string[])[]
    readonly content: string
}

/**
 * NIP-01 fixes the id input to a positional array: index 0 is the literal
 * `0`, then pubkey, created_at, kind, tags and content in that order. Any
 * other serialization produces an id relays will not accept the signature for.
 */
export function serializeNostrEventTemplate(event: NostrEventTemplate): string {
    return JSON.stringify([
        0,
        event.pubkey,
        event.created_at,
        event.kind,
        event.tags,
        event.content,
    ])
}

export function nostrEventId(event: NostrEventTemplate): string {
    return nostrSha256Hex(serializeNostrEventTemplate(event))
}

export interface CreateNostrTextNoteEventInput {
    readonly privateKey: string
    readonly text: string
    readonly createdAt: number
    readonly tags?: readonly (readonly string[])[]
}

/**
 * Build and sign a `kind: 1` text note. The signature is BIP-340 Schnorr over
 * the event id bytes, which is exactly what a relay verifies before it stores
 * the event.
 */
export function createNostrTextNoteEvent(input: CreateNostrTextNoteEventInput): NostrEvent {
    const privateKey = normalizeNostrPrivateKey(input.privateKey)
    const template: NostrEventTemplate = {
        pubkey: nostrPublicKeyFromPrivateKey(privateKey),
        created_at: input.createdAt,
        kind: NOSTR_EVENT_KIND_TEXT_NOTE,
        tags: input.tags ?? [],
        content: input.text,
    }
    const id = nostrEventId(template)
    const sig = schnorr.sign(hexToBytes(id), hexToBytes(privateKey))
    return {
        id,
        pubkey: template.pubkey,
        created_at: template.created_at,
        kind: template.kind,
        tags: template.tags,
        content: template.content,
        sig: bytesToHex(sig),
    }
}

/**
 * Recompute the id and check the signature. Relays do this too, so a publisher
 * that signs wrongly fails here with a clear message instead of collecting one
 * rejection per relay.
 */
export function verifyNostrEvent(event: NostrEvent): boolean {
    const expectedId = nostrEventId(event)
    if (expectedId !== event.id) return false
    try {
        return schnorr.verify(hexToBytes(event.sig), hexToBytes(event.id), hexToBytes(event.pubkey))
    } catch {
        // A malformed signature is a failed verification, not a thrown error.
        return false
    }
}
