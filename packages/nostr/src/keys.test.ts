import { describe, expect, it } from 'bun:test'

import { hexToBytes } from '@noble/hashes/utils.js'
import { bech32 } from '@scure/base'

import {
    decodeNostrNoteId,
    decodeNostrNpub,
    encodeNostrNoteId,
    encodeNostrNpub,
    isNostrNpub,
    isNostrPrivateKey,
    normalizeNostrPrivateKey,
    nostrPublicKeyFromPrivateKey,
    NOSTR_REDACTED,
    redactNostrSecrets,
} from './keys'
import {
    formatNostrRelayList,
    isNostrRelayUrl,
    normalizeNostrRelayList,
    normalizeNostrRelayUrl,
    parseNostrRelayList,
    parseNostrRelayText,
} from './relay-url'

const PRIVATE_KEY_HEX = '15a3a1d1a8e2c3f4b5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c'

function nsecFor(hex: string): string {
    return bech32.encode('nsec', bech32.toWords(hexToBytes(hex)), 1_024)
}

describe('Nostr private keys', () => {
    it('accepts the hex form and returns it lowercased', () => {
        expect(normalizeNostrPrivateKey(PRIVATE_KEY_HEX)).toBe(PRIVATE_KEY_HEX)
        expect(normalizeNostrPrivateKey(PRIVATE_KEY_HEX.toUpperCase())).toBe(PRIVATE_KEY_HEX)
        expect(normalizeNostrPrivateKey(` ${PRIVATE_KEY_HEX} `)).toBe(PRIVATE_KEY_HEX)
    })

    it('accepts the NIP-19 nsec form and derives the same hex key', () => {
        expect(normalizeNostrPrivateKey(nsecFor(PRIVATE_KEY_HEX))).toBe(PRIVATE_KEY_HEX)
        expect(isNostrPrivateKey(nsecFor(PRIVATE_KEY_HEX))).toBe(true)
    })

    it('rejects a malformed nsec, a short hex key and an out of range scalar', () => {
        expect(isNostrPrivateKey('nsec1qqqqqqqq')).toBe(false)
        expect(isNostrPrivateKey('nsec1')).toBe(false)
        expect(isNostrPrivateKey('abc123')).toBe(false)
        expect(isNostrPrivateKey('')).toBe(false)
        expect(isNostrPrivateKey(`${PRIVATE_KEY_HEX}00`)).toBe(false)
        expect(isNostrPrivateKey('0'.repeat(64))).toBe(false)
        expect(isNostrPrivateKey('f'.repeat(64))).toBe(false)
        expect(
            isNostrPrivateKey(`${PRIVATE_KEY_HEX.slice(0, 32)} ${PRIVATE_KEY_HEX.slice(32)}`)
        ).toBe(false)
    })

    it('rejects an uppercase nsec, which NIP-19 does not define', () => {
        expect(isNostrPrivateKey(nsecFor(PRIVATE_KEY_HEX).toUpperCase())).toBe(false)
    })
})

describe('NIP-19 encodings', () => {
    it('derives the hex public key and an npub that decodes back to it', () => {
        const publicKey = nostrPublicKeyFromPrivateKey(PRIVATE_KEY_HEX)
        const npub = encodeNostrNpub(publicKey)

        expect(publicKey).toMatch(/^[0-9a-f]{64}$/u)
        expect(npub.startsWith('npub1')).toBe(true)
        expect(isNostrNpub(npub)).toBe(true)
        expect(decodeNostrNpub(npub)).toBe(publicKey)

        const decoded = bech32.decode(npub as `${string}1${string}`, 1_024)
        expect(decoded.prefix).toBe('npub')
        expect(Uint8Array.from(bech32.fromWords(decoded.words))).toEqual(hexToBytes(publicKey))
    })

    it('round-trips a note1 event id', () => {
        const eventId = 'a'.repeat(64)
        const noteId = encodeNostrNoteId(eventId)

        expect(noteId.startsWith('note1')).toBe(true)
        expect(decodeNostrNoteId(noteId)).toBe(eventId)
    })

    it('refuses to encode a value that is not a 32 byte key', () => {
        expect(() => encodeNostrNpub('abcd')).toThrow()
        expect(() => encodeNostrNoteId('zz')).toThrow()
        expect(() => decodeNostrNpub('npub1qqqq')).toThrow()
    })
})

describe('Nostr secret redaction', () => {
    it('removes the supplied key, its hex form and any nsec run', () => {
        const nsec = nsecFor(PRIVATE_KEY_HEX)
        const message = `Relay answered invalid: ${PRIVATE_KEY_HEX} for ${nsec}`

        const redacted = redactNostrSecrets(message, [PRIVATE_KEY_HEX])

        expect(redacted).not.toContain(PRIVATE_KEY_HEX)
        expect(redacted).not.toContain(nsec)
        expect(redacted).toContain(NOSTR_REDACTED)
    })

    it('removes an nsec even when the caller forgets to pass it', () => {
        const nsec = nsecFor(PRIVATE_KEY_HEX)
        expect(redactNostrSecrets(`key ${nsec}`)).toBe(`key ${NOSTR_REDACTED}`)
    })

    it('removes a hex key a relay echoed back in upper case', () => {
        // Hex is not case-sensitive, so a relay that upper-cases the key in its
        // rejection message must still not get it into a log line.
        const message = `Relay answered invalid: ${PRIVATE_KEY_HEX.toUpperCase()}`

        const redacted = redactNostrSecrets(message, [PRIVATE_KEY_HEX])

        expect(redacted).not.toContain(PRIVATE_KEY_HEX.toUpperCase())
        expect(redacted).toBe(`Relay answered invalid: ${NOSTR_REDACTED}`)
    })

    it('leaves an event id and a public key readable', () => {
        const message = `Event ${'b'.repeat(64)} signed by ${'c'.repeat(64)} was accepted`
        expect(redactNostrSecrets(message, [PRIVATE_KEY_HEX])).toBe(message)
    })
})

describe('Nostr relay addresses', () => {
    it('normalizes a public wss relay to its origin', () => {
        expect(normalizeNostrRelayUrl('wss://relay.damus.io')).toBe('wss://relay.damus.io')
        expect(normalizeNostrRelayUrl('wss://relay.damus.io/')).toBe('wss://relay.damus.io')
        expect(normalizeNostrRelayUrl('wss://nos.lol:443')).toBe('wss://nos.lol')
    })

    it('rejects plain ws for a public relay and keeps it for a loopback relay', () => {
        expect(isNostrRelayUrl('ws://relay.damus.io')).toBe(false)
        expect(isNostrRelayUrl('ws://127.0.0.1:7777')).toBe(true)
        expect(isNostrRelayUrl('ws://[::1]:7777')).toBe(true)
        expect(normalizeNostrRelayUrl('ws://localhost:7777/')).toBe('ws://localhost:7777')
        expect(isNostrRelayUrl('ws://192.168.1.10:7777')).toBe(false)
    })

    it('rejects private, link-local and mDNS destinations', () => {
        for (const relay of [
            'wss://10.0.0.5',
            'wss://192.168.1.10',
            'wss://172.16.0.9',
            'wss://169.254.169.254',
            'wss://100.64.0.1',
            'wss://relay.local',
            'wss://relay.internal',
            'wss://[fd00::1]',
            'wss://[fe80::1]',
        ]) {
            expect(isNostrRelayUrl(relay)).toBe(false)
        }
        // A loopback relay is the development exception, never a private network.
        expect(isNostrRelayUrl('wss://127.0.0.1')).toBe(true)
        expect(isNostrRelayUrl('wss://[::1]')).toBe(true)
    })

    it('rejects a private address hidden in an IPv4-mapped IPv6 literal', () => {
        // The URL parser rewrites the dotted tail to the compressed hex form, so
        // the rule has to read the hex groups rather than a dotted address.
        for (const relay of [
            'wss://[::ffff:10.0.0.5]',
            'wss://[::ffff:a00:5]',
            'wss://[::ffff:192.168.1.10]',
            'wss://[::ffff:c0a8:10a]',
            'wss://[::ffff:169.254.169.254]',
            'wss://[::ffff:a9fe:a9fe]',
            'wss://[0:0:0:0:0:ffff:10.0.0.5]',
        ]) {
            expect(isNostrRelayUrl(relay)).toBe(false)
        }
    })

    it('rejects an internal or private name written with a trailing dot', () => {
        for (const relay of [
            'wss://relay.local.',
            'wss://relay.internal.',
            'wss://relay.internal.:7777',
        ]) {
            expect(isNostrRelayUrl(relay)).toBe(false)
        }
        // A trailing dot is the same public name, not a different destination.
        expect(isNostrRelayUrl('wss://relay.damus.io.')).toBe(true)
    })

    it('does not judge a DNS name by the first two letters of an IPv6 prefix', () => {
        // `fc`/`fd` mark a unique-local IPv6 literal, which always carries a
        // colon; a public hostname that merely starts with those letters is fine.
        expect(isNostrRelayUrl('wss://fc.relay.example')).toBe(true)
        expect(isNostrRelayUrl('wss://fd.example.com')).toBe(true)
    })

    it('rejects credentials, query strings, fragments, sub-paths and other schemes', () => {
        expect(isNostrRelayUrl('wss://user:secret@relay.damus.io')).toBe(false)
        expect(isNostrRelayUrl('wss://relay.damus.io?token=1')).toBe(false)
        expect(isNostrRelayUrl('wss://relay.damus.io#fragment')).toBe(false)
        expect(isNostrRelayUrl('wss://relay.damus.io/nostr')).toBe(false)
        expect(isNostrRelayUrl('https://relay.damus.io')).toBe(false)
        expect(isNostrRelayUrl('')).toBe(false)
        expect(isNostrRelayUrl('   ')).toBe(false)
        expect(isNostrRelayUrl('wss://relay.damus.io ')).toBe(false)
    })

    it('collapses repeats and refuses an empty or oversized relay set', () => {
        expect(
            normalizeNostrRelayList([
                'wss://relay.damus.io',
                'wss://relay.damus.io/',
                'wss://nos.lol',
            ])
        ).toEqual(['wss://relay.damus.io', 'wss://nos.lol'])
        expect(() => normalizeNostrRelayList([])).toThrow()
        expect(() =>
            normalizeNostrRelayList(
                Array.from({ length: 11 }, (_, index) => `wss://r${index}.example.com`)
            )
        ).toThrow()
        expect(
            normalizeNostrRelayList(
                Array.from({ length: 10 }, (_, index) => `wss://r${index}.example.com`)
            )
        ).toHaveLength(10)
    })

    it('reads relays from the text the dialog accepts and writes them back to one column', () => {
        expect(parseNostrRelayText('wss://a.example\n\n  wss://b.example  \n')).toEqual([
            'wss://a.example',
            'wss://b.example',
        ])
        expect(parseNostrRelayText('wss://a.example, wss://b.example')).toEqual([
            'wss://a.example',
            'wss://b.example',
        ])
        const relays = ['wss://relay.damus.io', 'wss://nos.lol']
        expect(parseNostrRelayList(formatNostrRelayList(relays))).toEqual(relays)
    })
})
