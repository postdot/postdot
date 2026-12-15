import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import { schnorr } from '@noble/curves/secp256k1.js'
import { hexToBytes } from '@noble/hashes/utils.js'
import { bech32 } from '@scure/base'

import type { NostrEvent } from './contract'
import {
    createNostrTextNoteEvent,
    nostrEventId,
    serializeNostrEventTemplate,
    verifyNostrEvent,
} from './event'

const PRIVATE_KEY_HEX = '15a3a1d1a8e2c3f4b5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c'
const CREATED_AT = 1_800_000_000

function nsecFor(hex: string): string {
    return bech32.encode('nsec', bech32.toWords(hexToBytes(hex)), 1_024)
}

describe('NIP-01 event identity', () => {
    it('serializes the id input as the positional array NIP-01 fixes', () => {
        const serialized = serializeNostrEventTemplate({
            pubkey: 'a'.repeat(64),
            created_at: CREATED_AT,
            kind: 1,
            tags: [['t', 'postdot']],
            content: 'hello',
        })
        expect(serialized).toBe(`[0,"${'a'.repeat(64)}",${CREATED_AT},1,[["t","postdot"]],"hello"]`)
    })

    it('hashes that serialization with SHA-256 to produce the event id', () => {
        const template = {
            pubkey: 'b'.repeat(64),
            created_at: CREATED_AT,
            kind: 1,
            tags: [],
            content: 'A note',
        }
        const expected = createHash('sha256')
            .update(serializeNostrEventTemplate(template))
            .digest('hex')

        expect(nostrEventId(template)).toBe(expected)
    })
})

describe('Nostr note signing', () => {
    it('signs a kind 1 note whose id and BIP-340 signature both verify', () => {
        const event = createNostrTextNoteEvent({
            privateKey: PRIVATE_KEY_HEX,
            text: 'Postdot publishes to Nostr',
            createdAt: CREATED_AT,
        })

        expect(event.kind).toBe(1)
        expect(event.created_at).toBe(CREATED_AT)
        expect(event.tags).toEqual([])
        expect(event.content).toBe('Postdot publishes to Nostr')
        expect(event.pubkey).toMatch(/^[0-9a-f]{64}$/u)
        expect(event.id).toBe(nostrEventId(event))
        expect(event.sig).toMatch(/^[0-9a-f]{128}$/u)

        expect(verifyNostrEvent(event)).toBe(true)
        expect(
            schnorr.verify(hexToBytes(event.sig), hexToBytes(event.id), hexToBytes(event.pubkey))
        ).toBe(true)
    })

    it('produces the same event for the hex key and its nsec form', () => {
        const fromHex = createNostrTextNoteEvent({
            privateKey: PRIVATE_KEY_HEX,
            text: 'Same identity',
            createdAt: CREATED_AT,
        })
        const fromNsec = createNostrTextNoteEvent({
            privateKey: nsecFor(PRIVATE_KEY_HEX),
            text: 'Same identity',
            createdAt: CREATED_AT,
        })

        expect(fromNsec.pubkey).toBe(fromHex.pubkey)
        expect(fromNsec.id).toBe(fromHex.id)
        expect(verifyNostrEvent(fromNsec)).toBe(true)
    })

    it('rejects a tampered content, id, public key or signature', () => {
        const event = createNostrTextNoteEvent({
            privateKey: PRIVATE_KEY_HEX,
            text: 'Original',
            createdAt: CREATED_AT,
        })
        const tampered: NostrEvent[] = [
            { ...event, content: 'Tampered' },
            { ...event, id: 'f'.repeat(64) },
            { ...event, pubkey: 'f'.repeat(64) },
            { ...event, sig: 'f'.repeat(128) },
            { ...event, sig: 'not-a-signature' },
        ]

        for (const candidate of tampered) expect(verifyNostrEvent(candidate)).toBe(false)
    })

    it('refuses an invalid private key instead of signing with it', () => {
        expect(() =>
            createNostrTextNoteEvent({
                privateKey: 'f'.repeat(64),
                text: 'Invalid scalar',
                createdAt: CREATED_AT,
            })
        ).toThrow()
    })
})
