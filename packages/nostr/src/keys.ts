import { schnorr } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { bech32 } from '@scure/base'

import { NOSTR_MAX_PRIVATE_KEY_LENGTH } from './contract'

/** Written wherever a key would otherwise reach a log, an error or a receipt. */
export const NOSTR_REDACTED = '[redacted]' as const

const SECRET_KEY_HEX_PATTERN = /^[0-9a-f]{64}$/u
/** Public prefixes that carry a private key, so a stray one is always scrubbed. */
const BECH32_SECRET_PATTERN = /nsec1[02-9ac-hj-np-z]{6,}/giu
const BECH32_PUBLIC_KEY_PATTERN = /npub1[02-9ac-hj-np-z]{6,}/u

function invalidKey(): TypeError {
    return new TypeError('Nostr private key is invalid')
}

function hasWhitespaceOrControl(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x20 || code === 0x7f) return true
    }
    return /\s/u.test(value)
}

function decodeBech32Payload(value: string, prefix: 'nsec' | 'npub' | 'note'): Uint8Array {
    const decoded = bech32.decode(value as `${string}1${string}`, 1_024)
    if (decoded.prefix !== prefix) throw invalidKey()
    const payload = Uint8Array.from(bech32.fromWords(decoded.words))
    if (payload.length !== 32) throw invalidKey()
    return payload
}

function encodeBech32Payload(prefix: 'npub' | 'note', payload: string): string {
    return bech32.encode(prefix, bech32.toWords(hexToBytes(payload)), 1_024)
}

/**
 * Accept either a NIP-19 `nsec1…` key or the 64-character hex form that
 * `nak` and most key generators also print, and return the hex form so the
 * rest of the package deals in one representation. Whitespace and control
 * characters inside the value are rejected, and the key must be a usable
 * secp256k1 scalar, so a mistyped key fails here rather than at the relay.
 */
export function normalizeNostrPrivateKey(value: string): string {
    if (typeof value !== 'string') throw invalidKey()
    const key = value.trim()
    if (key.length === 0 || key.length > NOSTR_MAX_PRIVATE_KEY_LENGTH) throw invalidKey()
    if (hasWhitespaceOrControl(key)) throw invalidKey()

    let hex: string
    if (SECRET_KEY_HEX_PATTERN.test(key.toLowerCase())) {
        hex = key.toLowerCase()
    } else {
        if (key !== key.toLowerCase()) throw invalidKey()
        hex = bytesToHex(decodeBech32Payload(key, 'nsec'))
    }

    try {
        schnorr.getPublicKey(hexToBytes(hex))
    } catch {
        throw invalidKey()
    }
    return hex
}

export function isNostrPrivateKey(value: string): boolean {
    try {
        normalizeNostrPrivateKey(value)
        return true
    } catch {
        return false
    }
}

/** NIP-01 public key: the 64-character hex x-only key relays index by. */
export function nostrPublicKeyFromPrivateKey(privateKey: string): string {
    return bytesToHex(schnorr.getPublicKey(hexToBytes(normalizeNostrPrivateKey(privateKey))))
}

/** NIP-19 `npub1…`, the identity a person recognizes and a viewer shows. */
export function encodeNostrNpub(publicKey: string): string {
    const hex = publicKey.toLowerCase()
    if (!SECRET_KEY_HEX_PATTERN.test(hex)) throw new TypeError('Nostr public key is invalid')
    return encodeBech32Payload('npub', hex)
}

export function decodeNostrNpub(npub: string): string {
    return bytesToHex(decodeBech32Payload(npub, 'npub'))
}

/** NIP-19 `note1…` for a published event id, which is what viewers read. */
export function encodeNostrNoteId(eventId: string): string {
    const hex = eventId.toLowerCase()
    if (!SECRET_KEY_HEX_PATTERN.test(hex)) throw new TypeError('Nostr event id is invalid')
    return encodeBech32Payload('note', hex)
}

export function decodeNostrNoteId(noteId: string): string {
    return bytesToHex(decodeBech32Payload(noteId, 'note'))
}

export function isNostrNpub(value: string): boolean {
    return BECH32_PUBLIC_KEY_PATTERN.test(value)
}

/** A key is matched as literal text, so its own characters are not a pattern. */
function escapePattern(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * Remove every private key from a message before it reaches a log line, an
 * error response or a stored outcome. Both the value the caller supplied and
 * its normalized hex form are scrubbed, and any `nsec1…` run is removed even
 * when the caller forgot to pass it. Hex is not case-sensitive, so a relay that
 * echoes the key back in upper case is scrubbed too.
 */
export function redactNostrSecrets(
    message: string,
    secrets: readonly (string | undefined)[] = []
): string {
    let redacted = message.replace(BECH32_SECRET_PATTERN, NOSTR_REDACTED)
    for (const secret of secrets) {
        if (typeof secret !== 'string' || secret.length < 16) continue
        redacted = redacted.replace(new RegExp(escapePattern(secret), 'giu'), NOSTR_REDACTED)
    }
    return redacted
}

/** SHA-256 over an already serialized NIP-01 event template. */
export function nostrSha256Hex(value: string): string {
    return bytesToHex(sha256(new TextEncoder().encode(value)))
}
