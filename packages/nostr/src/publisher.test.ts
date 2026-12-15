import { afterEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import { hexToBytes } from '@noble/hashes/utils.js'
import { bech32 } from '@scure/base'
import type { ServerWebSocket } from 'bun'

import type { NostrEvent } from './contract'
import { createNostrPublisher } from './publisher'

const PRIVATE_KEY_HEX = '15a3a1d1a8e2c3f4b5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c'
const INVALID_NSEC = 'nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'

type RelayBehavior =
    | 'accept'
    | 'duplicate'
    | 'reject-invalid'
    | 'rate-limited'
    | 'silent'
    | 'profile'
    | 'no-profile'

interface TestRelay {
    readonly url: string
    readonly received: NostrEvent[]
    readonly requests: string[]
    readonly stop: () => void
}

const running: TestRelay[] = []

function encodeFrame(value: unknown): string {
    return JSON.stringify(value)
}

/**
 * A real WebSocket relay on loopback: the publisher opens a socket, sends
 * `["EVENT", …]` and answers with `["OK", …]` exactly as a public relay does.
 * Each behaviour gets its own server because a relay address is an origin.
 */
function startRelay(
    behavior: RelayBehavior,
    options: { readonly message?: string } = {}
): TestRelay {
    const received: NostrEvent[] = []
    const requests: string[] = []

    const reply = (socket: ServerWebSocket<unknown>, event: NostrEvent): void => {
        switch (behavior) {
            case 'accept':
                socket.send(encodeFrame(['OK', event.id, true, '']))
                return
            case 'duplicate':
                socket.send(encodeFrame(['OK', event.id, true, 'duplicate: already have it']))
                return
            case 'reject-invalid':
                socket.send(
                    encodeFrame([
                        'OK',
                        event.id,
                        false,
                        options.message ?? 'invalid: event signature verification failed',
                    ])
                )
                return
            case 'rate-limited':
                socket.send(encodeFrame(['OK', event.id, false, 'rate-limited: slow down']))
                return
            case 'silent':
                return
            default:
                socket.send(encodeFrame(['OK', event.id, true, '']))
        }
    }

    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch(request, server) {
            if (server.upgrade(request)) return undefined
            return new Response('This test relay only speaks WebSocket', { status: 426 })
        },
        websocket: {
            message(socket, raw) {
                const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
                let frame: unknown
                try {
                    frame = JSON.parse(text)
                } catch {
                    return
                }
                if (!Array.isArray(frame)) return
                if (frame[0] === 'EVENT') {
                    received.push(frame[1] as NostrEvent)
                    reply(socket, frame[1] as NostrEvent)
                    return
                }
                if (frame[0] !== 'REQ' || frame.length < 3) return
                requests.push(text)
                const subscriptionId = String(frame[1])
                if (behavior === 'profile') {
                    socket.send(
                        encodeFrame([
                            'EVENT',
                            subscriptionId,
                            {
                                id: 'f'.repeat(64),
                                pubkey: (frame[2] as { authors?: string[] }).authors?.[0] ?? '',
                                created_at: 1_800_000_000,
                                kind: 0,
                                tags: [],
                                content: JSON.stringify({
                                    name: 'district9',
                                    display_name: 'District Nine',
                                }),
                                sig: '0'.repeat(128),
                            },
                        ])
                    )
                }
                socket.send(encodeFrame(['EOSE', subscriptionId]))
            },
        },
    })

    const relay: TestRelay = {
        url: `ws://127.0.0.1:${server.port}`,
        received,
        requests,
        stop: () => {
            void server.stop(true)
        },
    }
    running.push(relay)
    return relay
}

/**
 * A server that answers HTTP but never upgrades, which is what an unreachable
 * or misconfigured relay looks like from the publisher's side.
 */
function startUnresponsiveRelay(): { readonly url: string; readonly stop: () => void } {
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: () => new Response('This relay is not reachable', { status: 503 }),
    })
    return { url: `ws://127.0.0.1:${server.port}`, stop: () => void server.stop(true) }
}

afterEach(() => {
    while (running.length > 0) running.pop()?.stop()
})

function createTestPublisher() {
    return createNostrPublisher({
        timeoutMs: 2_000,
        profileLookupTimeoutMs: 400,
        now: () => 1_800_000_000_000,
    })
}

describe('Nostr publication', () => {
    it('publishes a signed kind 1 note and reports a note1 viewer link', async () => {
        const relay = startRelay('accept')
        const publisher = createTestPublisher()

        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'Postdot now publishes to Nostr',
        })

        expect(outcome.type).toBe('published')
        if (outcome.type !== 'published') return
        expect(outcome.externalId).toMatch(/^[0-9a-f]{64}$/u)
        expect(outcome.externalUrl).toMatch(/^https:\/\/njump\.me\/note1[02-9ac-hj-np-z]+$/u)

        expect(relay.received).toHaveLength(1)
        const event = relay.received[0]!
        expect(event.kind).toBe(1)
        expect(event.content).toBe('Postdot now publishes to Nostr')
        expect(event.created_at).toBe(1_800_000_000)
        expect(event.tags).toEqual([])
        expect(event.id).toBe(outcome.externalId)
        // The relay stores what it can verify: id and BIP-340 signature agree.
        expect(event.id).toBe(
            createHash('sha256')
                .update(
                    JSON.stringify([
                        0,
                        event.pubkey,
                        event.created_at,
                        event.kind,
                        event.tags,
                        event.content,
                    ])
                )
                .digest('hex')
        )
    })

    it('publishes when one relay fails and another accepts', async () => {
        const failing = startRelay('reject-invalid')
        const accepting = startRelay('accept')
        const publisher = createTestPublisher()

        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [failing.url, accepting.url],
            text: 'Fan out to every configured relay',
        })

        expect(outcome.type).toBe('published')
        expect(failing.received).toHaveLength(1)
        expect(accepting.received).toHaveLength(1)
        expect(failing.received[0]!.id).toBe(accepting.received[0]!.id)
    })

    it('treats a duplicate acknowledgement as published', async () => {
        const relay = startRelay('duplicate')
        const publisher = createTestPublisher()

        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'A note the relay already holds',
        })

        expect(outcome.type).toBe('published')
    })

    it('fails permanently with every relay answer when all relays refuse the note', async () => {
        const first = startRelay('reject-invalid')
        const second = startRelay('reject-invalid', {
            message: 'blocked: relay does not accept this author',
        })
        const publisher = createTestPublisher()

        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [first.url, second.url],
            text: 'Refused everywhere',
        })

        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type !== 'permanent_failure') return
        expect(outcome.code).toBe('relay_rejected')
        expect(outcome.errorMessage).toContain(first.url)
        expect(outcome.errorMessage).toContain(second.url)
        expect(outcome.errorMessage).toContain('invalid: event signature verification failed')
        expect(outcome.errorMessage).toContain('blocked: relay does not accept this author')
    })

    it('retries when every relay rate-limits the note', async () => {
        const relay = startRelay('rate-limited')
        const publisher = createTestPublisher()

        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'Slow down',
        })

        expect(outcome.type).toBe('retryable_failure')
        if (outcome.type !== 'retryable_failure') return
        expect(outcome.code).toBe('rate_limited')
        expect(outcome.errorMessage).toContain('rate-limited: slow down')
    })

    it('times out a relay that never acknowledges and stays retryable', async () => {
        const relay = startRelay('silent')
        const publisher = createNostrPublisher({
            timeoutMs: 150,
            now: () => 1_800_000_000_000,
        })

        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'No answer',
        })

        expect(outcome.type).toBe('retryable_failure')
        if (outcome.type !== 'retryable_failure') return
        expect(outcome.code).toBe('provider_timeout')
        expect(outcome.errorMessage).toContain('did not answer in time')
        expect(relay.received).toHaveLength(1)
    })

    it('classifies a relay reply it cannot parse without treating it as published', async () => {
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch(request, instance) {
                if (instance.upgrade(request)) return undefined
                return new Response('WebSocket only', { status: 426 })
            },
            websocket: {
                message(socket) {
                    socket.send('this is not a Nostr frame')
                },
            },
        })
        const publisher = createNostrPublisher({
            timeoutMs: 500,
            now: () => 1_800_000_000_000,
        })

        try {
            const outcome = await publisher.publishNote({
                privateKey: PRIVATE_KEY_HEX,
                relays: [`ws://127.0.0.1:${server.port}`],
                text: 'Garbage reply',
            })
            expect(outcome.type).toBe('retryable_failure')
            if (outcome.type !== 'retryable_failure') return
            expect(outcome.code).toBe('network_failure')
        } finally {
            void server.stop(true)
        }
    })
})

describe('Nostr credential and input failures', () => {
    it('rejects an nsec key that is not valid bech32', async () => {
        const relay = startRelay('accept')
        const outcome = await createTestPublisher().publishNote({
            privateKey: INVALID_NSEC,
            relays: [relay.url],
            text: 'Bad key',
        })

        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type !== 'permanent_failure') return
        expect(outcome.code).toBe('invalid_private_key')
        expect(relay.received).toHaveLength(0)
    })

    it('rejects a 64 character hex key outside the secp256k1 scalar range', async () => {
        const relay = startRelay('accept')
        const outcome = await createTestPublisher().publishNote({
            privateKey: 'f'.repeat(64),
            relays: [relay.url],
            text: 'Out of range',
        })

        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type !== 'permanent_failure') return
        expect(outcome.code).toBe('invalid_private_key')
        expect(relay.received).toHaveLength(0)
    })

    it('rejects a key with inner whitespace and an empty note', async () => {
        const relay = startRelay('accept')
        const publisher = createTestPublisher()

        const spaced = await publisher.publishNote({
            privateKey: `${PRIVATE_KEY_HEX.slice(0, 32)} ${PRIVATE_KEY_HEX.slice(32)}`,
            relays: [relay.url],
            text: 'Space inside the key',
        })
        expect(spaced.type).toBe('permanent_failure')

        const blank = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: '   ',
        })
        expect(blank.type).toBe('permanent_failure')
        if (blank.type !== 'permanent_failure') return
        expect(blank.code).toBe('invalid_input')
        expect(relay.received).toHaveLength(0)
    })

    it('rejects a note over the length limit before touching a relay', async () => {
        const relay = startRelay('accept')
        const outcome = await createTestPublisher().publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'x'.repeat(4_001),
        })

        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type !== 'permanent_failure') return
        expect(outcome.code).toBe('invalid_input')
        expect(relay.received).toHaveLength(0)
    })

    it('never lets the private key reach an error message a relay echoed it in', async () => {
        const relay = startRelay('reject-invalid', {
            message: `invalid: bad signature for key ${PRIVATE_KEY_HEX}`,
        })
        const outcome = await createTestPublisher().publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'Echoed key',
        })

        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type !== 'permanent_failure') return
        expect(outcome.errorMessage).not.toContain(PRIVATE_KEY_HEX)
        expect(outcome.errorMessage).toContain('[redacted]')
    })

    it('refuses relay addresses the destination rule does not allow', async () => {
        const outcome = await createTestPublisher().publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: ['wss://10.0.0.5/relay'],
            text: 'A private relay is not a public relay',
        })

        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type !== 'permanent_failure') return
        expect(outcome.code).toBe('no_relays')
    })
})

describe('Nostr connection verification', () => {
    it('derives the npub and reads the kind 0 profile name from a relay', async () => {
        const relay = startRelay('profile')
        const result = await createTestPublisher().verifyAccount({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
        })

        expect(result.kind).toBe('success')
        if (result.kind !== 'success') return
        expect(result.value.npub).toMatch(/^npub1[02-9ac-hj-np-z]+$/u)
        expect(result.value.publicKey).toMatch(/^[0-9a-f]{64}$/u)
        expect(result.value.displayName).toBe('District Nine')
        expect(result.value.relays).toEqual([relay.url])
        expect(relay.requests).toHaveLength(1)
        expect(relay.requests[0]).toContain('"kinds":[0]')
    })

    it('accepts an nsec private key and falls back to the npub when no profile exists', async () => {
        const relay = startRelay('no-profile')
        const hex = await createTestPublisher().verifyAccount({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
        })
        const nsec = await createTestPublisher().verifyAccount({
            privateKey: encodeNsec(PRIVATE_KEY_HEX),
            relays: [relay.url],
        })

        expect(hex.kind).toBe('success')
        expect(nsec.kind).toBe('success')
        if (hex.kind !== 'success' || nsec.kind !== 'success') return
        expect(nsec.value.publicKey).toBe(hex.value.publicKey)
        expect(hex.value.displayName).toBe(hex.value.npub)
    })

    it('asks for a retry when no relay accepts the socket', async () => {
        const unreachable = startUnresponsiveRelay()
        try {
            const result = await createNostrPublisher({
                timeoutMs: 200,
                profileLookupTimeoutMs: 100,
            }).verifyAccount({ privateKey: PRIVATE_KEY_HEX, relays: [unreachable.url] })

            expect(result.kind).toBe('failure')
            if (result.kind !== 'failure') return
            expect(result.outcome.type).toBe('retryable_failure')
            expect(result.outcome.errorMessage).toContain(unreachable.url)
        } finally {
            unreachable.stop()
        }
    })

    it('counts a dormant relay that opened the socket but sent no profile', async () => {
        const dormant = startRelay('silent')
        const result = await createTestPublisher().verifyAccount({
            privateKey: PRIVATE_KEY_HEX,
            relays: [dormant.url],
        })

        expect(result.kind).toBe('success')
        if (result.kind !== 'success') return
        expect(result.value.displayName).toBe(result.value.npub)
        expect(result.value.relays).toEqual([dormant.url])
    })

    it('verifies against one reachable relay out of several', async () => {
        const unreachable = startUnresponsiveRelay()
        const profile = startRelay('profile')
        try {
            const result = await createTestPublisher().verifyAccount({
                privateKey: PRIVATE_KEY_HEX,
                relays: [unreachable.url, profile.url],
            })

            expect(result.kind).toBe('success')
            if (result.kind !== 'success') return
            expect(result.value.relays).toEqual([profile.url])
        } finally {
            unreachable.stop()
        }
    })
})

function encodeNsec(hex: string): string {
    return bech32.encode('nsec', bech32.toWords(hexToBytes(hex)), 1_024)
}
