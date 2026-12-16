import { afterEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { createServer, type Socket } from 'node:net'

import { hexToBytes } from '@noble/hashes/utils.js'
import type { PrivateDestinationRule } from '@postdot/custom-http'
import { bech32 } from '@scure/base'
import type { ServerWebSocket } from 'bun'

import type { NostrEvent } from './contract'
import { createNostrTextNoteEvent } from './event'
import { createNostrPublisher } from './publisher'
import { lookupNostrRelayProfile, publishNostrEventToRelay } from './relay-client'
import { checkNostrRelayDestination } from './relay-destination'

const PRIVATE_KEY_HEX = '15a3a1d1a8e2c3f4b5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c'
const INVALID_NSEC = 'nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'
/** The note's own NIP-01 `created_at`, in whole seconds: part of the event id. */
const CREATED_AT = 1_800_000_000

type RelayBehavior =
    | 'accept'
    | 'duplicate'
    | 'dedupe'
    | 'reject-invalid'
    | 'rate-limited'
    | 'silent'
    | 'profile'
    | 'wrong-subscription'
    | 'wrong-author'
    | 'no-profile'

interface TestRelay {
    readonly url: string
    readonly received: NostrEvent[]
    readonly requests: string[]
    readonly closes: string[]
    /** Every `["OK", …]` frame the relay answered, in order. */
    readonly replies: string[]
    readonly stop: () => void
}

const running: TestRelay[] = []

/** Every relay this suite started, for the rules that name them; cleared per test. */
const startedRelayUrls: string[] = []

/** The operator rule that admits one loopback test relay and no other destination. */
function loopbackRelayRule(relayUrl: string): PrivateDestinationRule {
    return {
        kind: 'cidr',
        cidr: '127.0.0.0/8',
        port: Number(new URL(relayUrl).port),
        schemes: ['http'],
    }
}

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
    const closes: string[] = []
    const replies: string[] = []
    const stored = new Set<string>()

    const reply = (socket: ServerWebSocket<unknown>, event: NostrEvent): void => {
        const answer = (frame: unknown): void => {
            const text = encodeFrame(frame)
            replies.push(text)
            socket.send(text)
        }
        switch (behavior) {
            case 'accept':
                answer(['OK', event.id, true, ''])
                return
            case 'duplicate':
                answer(['OK', event.id, true, 'duplicate: already have it'])
                return
            case 'dedupe':
                // A NIP-20 relay stores one event per id and answers a repeat
                // with `duplicate:` instead of a second note.
                if (stored.has(event.id)) {
                    answer(['OK', event.id, true, 'duplicate: already have it'])
                    return
                }
                stored.add(event.id)
                answer(['OK', event.id, true, ''])
                return
            case 'reject-invalid':
                answer([
                    'OK',
                    event.id,
                    false,
                    options.message ?? 'invalid: event signature verification failed',
                ])
                return
            case 'rate-limited':
                answer(['OK', event.id, false, 'rate-limited: slow down'])
                return
            case 'silent':
                return
            default:
                answer(['OK', event.id, true, ''])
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
                if (frame[0] === 'CLOSE') {
                    closes.push(text)
                    return
                }
                if (frame[0] !== 'REQ' || frame.length < 3) return
                requests.push(text)
                const subscriptionId = String(frame[1])
                const askedPubkey = (frame[2] as { authors?: string[] }).authors?.[0] ?? ''
                const profileFrame = (frameSubscriptionId: string, pubkey: string): string =>
                    encodeFrame([
                        'EVENT',
                        frameSubscriptionId,
                        {
                            id: 'f'.repeat(64),
                            pubkey,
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
                if (behavior === 'profile') {
                    socket.send(profileFrame(subscriptionId, askedPubkey))
                } else if (behavior === 'wrong-subscription') {
                    socket.send(profileFrame(`${subscriptionId}-other`, askedPubkey))
                } else if (behavior === 'wrong-author') {
                    socket.send(profileFrame(subscriptionId, 'b'.repeat(64)))
                }
                socket.send(encodeFrame(['EOSE', subscriptionId]))
            },
        },
    })

    const relay: TestRelay = {
        url: `ws://127.0.0.1:${server.port}`,
        received,
        requests,
        closes,
        replies,
        stop: () => {
            void server.stop(true)
        },
    }
    running.push(relay)
    startedRelayUrls.push(relay.url)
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
    const url = `ws://127.0.0.1:${server.port}`
    startedRelayUrls.push(url)
    return { url, stop: () => void server.stop(true) }
}

/**
 * A raw TCP listener that only counts connections. A refused relay must
 * never reach it: no socket, however briefly, is opened to the address.
 */
async function startCountingServer(): Promise<{
    readonly port: number
    readonly connections: () => number
    readonly stop: () => Promise<void>
}> {
    let count = 0
    const server = createServer(socket => {
        count += 1
        socket.destroy()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
        throw new Error('Expected a TCP listener address')
    }
    return {
        port: address.port,
        connections: () => count,
        stop: () => new Promise<void>(resolve => server.close(() => resolve())),
    }
}

/**
 * A raw TCP listener that accepts and holds connections without ever
 * speaking, so a client socket stays in CONNECTING until its own timeout
 * closes it.
 */
async function startHangingServer(): Promise<{
    readonly port: number
    readonly connections: () => number
    readonly stop: () => Promise<void>
}> {
    let count = 0
    const held: Socket[] = []
    const server = createServer(socket => {
        count += 1
        held.push(socket)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') {
        throw new Error('Expected a TCP listener address')
    }
    return {
        port: address.port,
        connections: () => count,
        stop: () =>
            new Promise<void>(resolve => {
                for (const socket of held) socket.destroy()
                server.close(() => resolve())
            }),
    }
}

afterEach(() => {
    while (running.length > 0) running.pop()?.stop()
    startedRelayUrls.length = 0
})

function createTestPublisher() {
    return createNostrPublisher({
        timeoutMs: 2_000,
        profileLookupTimeoutMs: 400,
        // The test relays listen on loopback, so the suite plays the part of an
        // installation whose operator rules name exactly those relays.
        privateDestinations: startedRelayUrls.map(loopbackRelayRule),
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
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
            privateDestinations: [loopbackRelayRule(relay.url)],
        })

        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'No answer',
            createdAt: CREATED_AT,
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
            privateDestinations: [loopbackRelayRule(`ws://127.0.0.1:${server.port}`)],
        })

        try {
            const outcome = await publisher.publishNote({
                privateKey: PRIVATE_KEY_HEX,
                relays: [`ws://127.0.0.1:${server.port}`],
                text: 'Garbage reply',
                createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
        })
        expect(spaced.type).toBe('permanent_failure')

        const blank = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: '   ',
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
            createdAt: CREATED_AT,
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
                privateDestinations: [loopbackRelayRule(unreachable.url)],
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

describe('Nostr note identity across attempts', () => {
    it('signs one note for two identical attempts and the relay answers the second as a duplicate', async () => {
        const relay = startRelay('dedupe')
        const publisher = createTestPublisher()
        const input = {
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'One note, however many attempts it takes',
            createdAt: CREATED_AT,
        }

        const first = await publisher.publishNote(input)
        const second = await publisher.publishNote(input)

        expect(first.type).toBe('published')
        expect(second.type).toBe('published')
        if (first.type !== 'published' || second.type !== 'published') return
        // The same created_at in produces the same event id out, so the retry
        // cannot be a second note even though it is a second send.
        expect(second.externalId).toBe(first.externalId)
        expect(relay.received).toHaveLength(2)
        expect(relay.received[0]!.id).toBe(relay.received[1]!.id)
        expect(relay.received[1]!.created_at).toBe(CREATED_AT)
        // The relay stored the first and answered the second with a NIP-20 no-op.
        expect(relay.replies[0]).toBe(JSON.stringify(['OK', relay.received[0]!.id, true, '']))
        expect(relay.replies[1]).toContain('duplicate:')
    })

    it('refuses a created_at that is not a whole second', async () => {
        const relay = startRelay('accept')
        const outcome = await createTestPublisher().publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'A created_at is a whole second',
            createdAt: CREATED_AT + 0.5,
        })

        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(relay.received).toHaveLength(0)
    })
})

describe('Nostr cancellation', () => {
    it('stops before sending when the effect is already cancelled', async () => {
        const relay = startRelay('accept')
        const controller = new AbortController()
        controller.abort()

        await expect(
            createTestPublisher().publishNote({
                privateKey: PRIVATE_KEY_HEX,
                relays: [relay.url],
                text: 'Cancelled before it began',
                createdAt: CREATED_AT,
                signal: controller.signal,
            })
        ).rejects.toBeDefined()
        expect(relay.received).toHaveLength(0)
    })

    it('settles a cancelled publish without waiting for the relay timeout', async () => {
        const relay = startRelay('silent')
        const publisher = createNostrPublisher({
            timeoutMs: 1_500,
            privateDestinations: [loopbackRelayRule(relay.url)],
        })
        const controller = new AbortController()
        const startedAt = Date.now()
        const pending = publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'Cancelled while waiting for an answer',
            createdAt: CREATED_AT,
            signal: controller.signal,
        })

        // The frame reached the relay, so this cancels the wait for its answer.
        await new Promise<void>(resolve => setTimeout(resolve, 50))
        controller.abort()

        await expect(pending).rejects.toBeDefined()
        expect(Date.now() - startedAt).toBeLessThan(1_000)
        expect(relay.received).toHaveLength(1)
    })
})

describe('Nostr relay destination rule', () => {
    it('refuses a public-looking name that resolves into a private network', async () => {
        const publisher = createNostrPublisher({
            timeoutMs: 200,
            resolveHostname: async () => [{ address: '10.0.0.5', family: 4 as const }],
        })
        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: ['wss://10.0.0.5.sslip.io'],
            text: 'A name is not an address',
            createdAt: CREATED_AT,
        })

        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'no_relays' })
        if (outcome.type !== 'permanent_failure') return
        expect(outcome.errorMessage).toContain('wss://10.0.0.5.sslip.io')
        expect(outcome.errorMessage).toContain('10.0.0.5')
    })

    it('allows a name that only resolves to public addresses', async () => {
        const verdict = await checkNostrRelayDestination('wss://relay.example', {
            resolveHostname: async () => [
                { address: '203.0.114.10', family: 4 as const },
                { address: '2606:4700::6810:84e5', family: 6 as const },
            ],
        })

        expect(verdict).toMatchObject({
            kind: 'allowed',
            endpoint: { hostname: 'relay.example', port: 443, scheme: 'wss' },
            selectedAddress: { address: '203.0.114.10', family: 4 },
        })
    })

    it('refuses a name that resolves to loopback, link-local or unique-local', async () => {
        for (const address of ['127.0.0.1', '169.254.169.254', 'fd00::1', '::1']) {
            const verdict = await checkNostrRelayDestination('wss://relay.example', {
                resolveHostname: async () => [
                    { address: '203.0.114.10', family: 4 as const },
                    { address, family: address.includes(':') ? (6 as const) : (4 as const) },
                ],
            })
            expect(verdict).toEqual({ kind: 'denied', addresses: [address] })
        }
    })

    it('refuses a loopback relay unless an operator rule matches it', async () => {
        // A development relay and a request to whatever else listens on the
        // installation's loopback are the same socket, so the default is closed.
        expect(await checkNostrRelayDestination('ws://127.0.0.1:7777')).toEqual({
            kind: 'denied',
            addresses: ['127.0.0.1'],
        })
        expect(await checkNostrRelayDestination('wss://[::1]:7777')).toEqual({
            kind: 'denied',
            addresses: ['::1'],
        })
        const rule: PrivateDestinationRule = {
            kind: 'cidr',
            cidr: '127.0.0.0/8',
            port: 7777,
            schemes: ['http'],
        }
        expect(
            await checkNostrRelayDestination('ws://127.0.0.1:7777', {
                privateDestinations: [rule],
            })
        ).toMatchObject({
            kind: 'allowed',
            selectedAddress: { address: '127.0.0.1', family: 4 },
        })
        // The same loopback host at another port, or under the encrypted
        // scheme counterpart, is a different destination than the rule allows.
        expect(
            await checkNostrRelayDestination('ws://127.0.0.1:7778', {
                privateDestinations: [rule],
            })
        ).toEqual({ kind: 'denied', addresses: ['127.0.0.1'] })
        expect(
            await checkNostrRelayDestination('wss://127.0.0.1:7777', {
                privateDestinations: [rule],
            })
        ).toEqual({ kind: 'denied', addresses: ['127.0.0.1'] })
    })

    it('refuses a private address unless an operator rule matches it', async () => {
        expect(await checkNostrRelayDestination('wss://10.0.0.5')).toEqual({
            kind: 'denied',
            addresses: ['10.0.0.5'],
        })
        const rule: PrivateDestinationRule = {
            kind: 'cidr',
            cidr: '10.0.0.0/8',
            port: 443,
            schemes: ['https'],
        }
        expect(
            await checkNostrRelayDestination('wss://10.0.0.5', {
                privateDestinations: [rule],
            })
        ).toMatchObject({ kind: 'allowed' })
        expect(
            await checkNostrRelayDestination('wss://10.0.0.5:8443', {
                privateDestinations: [rule],
            })
        ).toEqual({ kind: 'denied', addresses: ['10.0.0.5'] })
    })

    it('names the exact host, port and scheme a hostname rule allows', async () => {
        const resolvePrivate = async () => [{ address: '10.0.0.5', family: 4 as const }]
        const rule: PrivateDestinationRule = {
            kind: 'hostname',
            hostname: 'relay.example',
            port: 8443,
            schemes: ['https'],
        }
        expect(
            await checkNostrRelayDestination('wss://relay.example:8443', {
                resolveHostname: resolvePrivate,
                privateDestinations: [rule],
            })
        ).toMatchObject({ kind: 'allowed' })
        // Allowing one private destination must not admit any other: a
        // different name, or the same name at the default port, stays closed.
        expect(
            await checkNostrRelayDestination('wss://other.example:8443', {
                resolveHostname: resolvePrivate,
                privateDestinations: [rule],
            })
        ).toEqual({ kind: 'denied', addresses: ['10.0.0.5'] })
        expect(
            await checkNostrRelayDestination('wss://relay.example', {
                resolveHostname: resolvePrivate,
                privateDestinations: [rule],
            })
        ).toEqual({ kind: 'denied', addresses: ['10.0.0.5'] })
    })

    it('never allows a metadata address, even with a matching rule', async () => {
        const verdict = await checkNostrRelayDestination('wss://relay.example', {
            resolveHostname: async () => [{ address: '169.254.169.254', family: 4 as const }],
            privateDestinations: [
                { kind: 'cidr', cidr: '169.254.0.0/16', port: 443, schemes: ['https'] },
            ],
        })

        expect(verdict).toEqual({ kind: 'denied', addresses: ['169.254.169.254'] })
    })

    it('refuses a plaintext relay to a public address', async () => {
        // `ws:` to a public host is the plaintext counterpart of public HTTP:
        // only the encrypted scheme may reach a public relay.
        const verdict = await checkNostrRelayDestination('ws://relay.example', {
            resolveHostname: async () => [{ address: '203.0.114.10', family: 4 as const }],
        })

        expect(verdict).toEqual({ kind: 'denied', addresses: [] })
    })

    it('never publishes to a loopback relay without a matching operator rule', async () => {
        const relay = startRelay('accept')
        const outcome = await createNostrPublisher({ timeoutMs: 500 }).publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [relay.url],
            text: 'A loopback relay is not a public relay',
            createdAt: CREATED_AT,
        })

        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'no_relays' })
        expect(relay.received).toHaveLength(0)
    })

    it('reports a name that does not resolve as unresolved, for the caller to refuse', async () => {
        const verdict = await checkNostrRelayDestination('wss://relay.example', {
            resolveHostname: async () => {
                throw new Error('NXDOMAIN')
            },
        })

        expect(verdict).toEqual({ kind: 'unresolved' })
    })

    it('never opens a connection to a relay the destination rule refuses', async () => {
        const counter = await startCountingServer()
        try {
            // The relay address is the counting listener itself, with no
            // operator rule admitting it: only the destination policy
            // stands between the publisher and this socket, so a refused
            // destination must not get so much as the TCP connection.
            const relay = `ws://127.0.0.1:${counter.port}`
            const outcome = await publishNostrEventToRelay(
                relay,
                createNostrTextNoteEvent({
                    privateKey: PRIVATE_KEY_HEX,
                    text: 'Never sent',
                    createdAt: CREATED_AT,
                }),
                {
                    timeoutMs: 1_000,
                    maxMessageBytes: 16_384,
                }
            )

            expect(outcome).toEqual({
                kind: 'unreachable',
                relay,
                detail: 'The relay resolves into a private network',
            })
            expect(counter.connections()).toBe(0)
        } finally {
            await counter.stop()
        }
    })

    it('connects to the verified address without resolving the name again', async () => {
        const relay = startRelay('accept')
        const port = new URL(relay.url).port
        let resolutions = 0
        const outcome = await publishNostrEventToRelay(
            `ws://relay.example:${port}`,
            createNostrTextNoteEvent({
                privateKey: PRIVATE_KEY_HEX,
                text: 'Pinned to the verified address',
                createdAt: CREATED_AT,
            }),
            {
                timeoutMs: 2_000,
                maxMessageBytes: 16_384,
                resolveHostname: async () => {
                    resolutions += 1
                    return [{ address: '127.0.0.1', family: 4 as const }]
                },
                privateDestinations: [
                    { kind: 'cidr', cidr: '127.0.0.0/8', port: Number(port), schemes: ['http'] },
                ],
            }
        )

        expect(outcome).toMatchObject({ kind: 'published', duplicate: false })
        expect(relay.received).toHaveLength(1)
        // The destination check resolved the name once; the socket then
        // connected to that verified address instead of resolving again,
        // so a rebinding answer cannot move it.
        expect(resolutions).toBe(1)
    })

    it('falls back to the next verified address when the first is dead', async () => {
        const relay = startRelay('accept')
        const port = new URL(relay.url).port
        const outcome = await publishNostrEventToRelay(
            `ws://relay.example:${port}`,
            createNostrTextNoteEvent({
                privateKey: PRIVATE_KEY_HEX,
                text: 'Second address answers',
                createdAt: CREATED_AT,
            }),
            {
                timeoutMs: 2_000,
                maxMessageBytes: 16_384,
                // Nothing listens on 127.0.0.2 at this port; the relay is
                // the second verified address.
                resolveHostname: async () => [
                    { address: '127.0.0.2', family: 4 as const },
                    { address: '127.0.0.1', family: 4 as const },
                ],
                privateDestinations: [
                    { kind: 'cidr', cidr: '127.0.0.0/8', port: Number(port), schemes: ['http'] },
                ],
            }
        )

        expect(outcome).toMatchObject({ kind: 'published', duplicate: false })
        expect(relay.received).toHaveLength(1)
    })

    it('times out quietly when closing a socket still connecting', async () => {
        const hanging = await startHangingServer()
        try {
            const relay = `ws://127.0.0.1:${hanging.port}`
            const outcome = await publishNostrEventToRelay(
                relay,
                createNostrTextNoteEvent({
                    privateKey: PRIVATE_KEY_HEX,
                    text: 'Never answered',
                    createdAt: CREATED_AT,
                }),
                {
                    timeoutMs: 150,
                    maxMessageBytes: 16_384,
                    privateDestinations: [loopbackRelayRule(relay)],
                }
            )

            // The handshake never completed, so the timeout closes a
            // CONNECTING socket: that close must not surface as an
            // unhandled socket error after the outcome is decided.
            expect(outcome).toEqual({ kind: 'timeout', relay })
            expect(hanging.connections()).toBe(1)
        } finally {
            await hanging.stop()
        }
    })

    it('publishes to a private LAN relay a matching operator rule admits', async () => {
        const relay = startRelay('accept')
        const port = new URL(relay.url).port
        // A private name stored without prejudice: normalization accepts it,
        // and the destination policy admits it because a rule names this
        // host, port and scheme — the same deferral custom HTTP channels get.
        const publisher = createNostrPublisher({
            timeoutMs: 2_000,
            resolveHostname: async () => [{ address: '127.0.0.1', family: 4 as const }],
            privateDestinations: [
                {
                    kind: 'hostname',
                    hostname: 'relay.internal',
                    port: Number(port),
                    schemes: ['http'],
                },
            ],
        })
        const outcome = await publisher.publishNote({
            privateKey: PRIVATE_KEY_HEX,
            relays: [`ws://relay.internal:${port}`],
            text: 'A LAN relay under an operator rule',
            createdAt: CREATED_AT,
        })

        expect(outcome.type).toBe('published')
        expect(relay.received).toHaveLength(1)
    })
})

describe('Nostr relay frame handling', () => {
    const PUBLIC_KEY = 'a'.repeat(64)

    it('does not send when the destination cannot be verified', async () => {
        const relay = 'wss://relay.example'
        const outcome = await publishNostrEventToRelay(
            relay,
            createNostrTextNoteEvent({
                privateKey: PRIVATE_KEY_HEX,
                text: 'Never sent',
                createdAt: CREATED_AT,
            }),
            {
                timeoutMs: 1_000,
                maxMessageBytes: 16_384,
                // The rule cannot confirm an address, so it must not guess
                // that the address is public.
                resolveHostname: async () => {
                    throw new Error('NXDOMAIN')
                },
            }
        )

        expect(outcome).toEqual({
            kind: 'unreachable',
            relay,
            detail: 'The relay destination could not be verified',
        })
    })

    it('does not read a profile when the destination cannot be verified', async () => {
        const relay = 'wss://relay.example'
        const result = await lookupNostrRelayProfile(relay, PUBLIC_KEY, {
            timeoutMs: 1_000,
            maxMessageBytes: 16_384,
            resolveHostname: async () => {
                throw new Error('NXDOMAIN')
            },
        })

        expect(result).toEqual({
            relay,
            reachable: false,
            profileName: null,
            detail: 'The relay destination could not be verified',
        })
    })

    it('finishes on EOSE instead of waiting out the profile deadline', async () => {
        const relay = startRelay('no-profile')
        const startedAt = Date.now()
        const result = await lookupNostrRelayProfile(relay.url, PUBLIC_KEY, {
            timeoutMs: 5_000,
            profileWaitMs: 5_000,
            maxMessageBytes: 16_384,
            privateDestinations: [loopbackRelayRule(relay.url)],
        })

        expect(result).toEqual({ relay: relay.url, reachable: true, profileName: null })
        expect(Date.now() - startedAt).toBeLessThan(1_000)
    })

    it('ignores a profile answer for another subscription or another author', async () => {
        for (const behavior of ['wrong-subscription', 'wrong-author'] as const) {
            const relay = startRelay(behavior)
            const result = await lookupNostrRelayProfile(relay.url, PUBLIC_KEY, {
                timeoutMs: 5_000,
                profileWaitMs: 5_000,
                maxMessageBytes: 16_384,
                privateDestinations: [loopbackRelayRule(relay.url)],
            })

            // The frame named the wrong subscription or the wrong author, so
            // the identity keeps its npub label instead of a borrowed name.
            expect(result).toEqual({ relay: relay.url, reachable: true, profileName: null })
        }
    })

    it('reads a profile answer that names this subscription and this author', async () => {
        const relay = startRelay('profile')
        const result = await lookupNostrRelayProfile(relay.url, PUBLIC_KEY, {
            timeoutMs: 5_000,
            profileWaitMs: 5_000,
            maxMessageBytes: 16_384,
            privateDestinations: [loopbackRelayRule(relay.url)],
        })

        expect(result).toEqual({
            relay: relay.url,
            reachable: true,
            profileName: 'District Nine',
        })
        await waitFor(() => relay.closes.length === 1)
        expect(relay.closes).toHaveLength(1)
    })
})

async function waitFor(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!predicate()) {
        if (Date.now() > deadline) throw new Error('The expected frame never arrived')
        await new Promise<void>(resolve => setTimeout(resolve, 5))
    }
}

function encodeNsec(hex: string): string {
    return bech32.encode('nsec', bech32.toWords(hexToBytes(hex)), 1_024)
}
