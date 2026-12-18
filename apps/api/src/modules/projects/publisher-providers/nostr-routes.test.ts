import { afterEach, describe, expect, it } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createNotificationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { NOSTR_PROVIDER, type NostrPublisherOptions } from '@postdot/nostr'

import { createApp } from '../../../app'
import { createPublisherRuntime } from '../../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(7)
const privateKey = '15a3a1d1a8e2c3f4b5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c'

const running: Array<() => void> = []

afterEach(() => {
    while (running.length > 0) running.pop()?.()
})

/**
 * A real relay on loopback. The route verifies a connection exactly as it does
 * against a public relay, so a dormant relay that completes the handshake and
 * sends no profile is the ordinary "no kind 0 metadata" case.
 */
function startRelay(): string {
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch(request, instance) {
            if (instance.upgrade(request)) return undefined
            return new Response('WebSocket only', { status: 426 })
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
                if (!Array.isArray(frame) || frame[0] !== 'REQ') return
                socket.send(JSON.stringify(['EOSE', String(frame[1])]))
            },
        },
    })
    running.push(() => {
        void server.stop(true)
    })
    return `ws://127.0.0.1:${server.port}`
}

/**
 * The relays below listen on loopback, so the route plays the part of an
 * installation whose operator rules name those relays. The policy itself is
 * covered by the tests that omit or mismatch the rule.
 */
function nostrPublisherOptions(...relayUrls: readonly string[]): NostrPublisherOptions {
    return {
        timeoutMs: 2_000,
        profileLookupTimeoutMs: 200,
        privateDestinations: relayUrls.map(relayUrl => ({
            kind: 'cidr' as const,
            cidr: '127.0.0.0/8',
            port: Number(new URL(relayUrl).port),
            schemes: ['http' as const],
        })),
    }
}

async function createFixture(options: NostrPublisherOptions = nostrPublisherOptions()) {
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey,
        publisherEncryptionKeyId: 'test-v1',
    })
    const auth = createAuth(database, { baseURL, secret })
    const notifications = createNotificationStore(database, { now: () => now + 1_000 })
    const app = createApp({
        auth,
        database,
        publisher,
        manualStore: { now: () => now },
        notifications,
        nostrPublisherOptions: options,
    })
    return { app, database, publisher }
}

async function signUp(app: ReturnType<typeof createApp>, email: string) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name: 'Postdot Operator',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0]
    expect(response.status).toBe(200)
    expect(cookie).toBeDefined()
    return cookie ?? ''
}

async function jsonRequest(
    app: ReturnType<typeof createApp>,
    path: string,
    cookie: string,
    init: RequestInit = {}
) {
    const headers = new Headers(init.headers)
    if (cookie.length > 0) headers.set('cookie', cookie)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
}

async function createNostrChannel(app: ReturnType<typeof createApp>, cookie: string) {
    const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name: 'Nostr project' }),
    })
    expect(projectResponse.status).toBe(201)
    const projectBody = (await projectResponse.json()) as { project: { id: string } }
    const channelResponse = await jsonRequest(
        app,
        `/api/projects/${projectBody.project.id}/channels`,
        cookie,
        {
            method: 'POST',
            body: JSON.stringify({ name: 'Notes', profile: 'nostr' }),
        }
    )
    expect(channelResponse.status).toBe(201)
    const channelBody = (await channelResponse.json()) as {
        channel: { id: string; profileId: string }
    }
    expect(channelBody.channel.profileId).toBe('nostr')
    return { projectId: projectBody.project.id, channelId: channelBody.channel.id }
}

function connectBody(relays: readonly string[], overrides: Record<string, unknown> = {}) {
    return JSON.stringify({ privateKey, relays, ...overrides })
}

describe('Nostr publisher connection routes', () => {
    it('verifies the identity against a relay and stores the key without exposing it', async () => {
        const relay = startRelay()
        const { app, database } = await createFixture(nostrPublisherOptions(relay))

        try {
            const cookie = await signUp(app, 'nostr-operator@postdot.local')
            const { projectId, channelId } = await createNostrChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/nostr/connect`,
                cookie,
                { method: 'POST', body: connectBody([relay]) }
            )

            expect(response.status).toBe(200)
            const body = (await response.json()) as { connection: Record<string, unknown> }
            expect(body.connection).toMatchObject({
                kind: NOSTR_PROVIDER,
                providerId: NOSTR_PROVIDER,
                endpointUrl: relay,
            })
            const destination = body.connection.destination as { type: string; id: string }
            expect(destination.type).toBe('account')
            expect(destination.id).toMatch(/^npub1[02-9ac-hj-np-z]+$/u)
            // The key never leaves the encrypted credential.
            expect(JSON.stringify(body)).not.toContain(privateKey)
            expect(JSON.stringify(body)).not.toContain('nsec1')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('rejects an unusable key or relay set without touching a relay', async () => {
        const { app, database } = await createFixture()

        try {
            const cookie = await signUp(app, 'nostr-invalid@postdot.local')
            const { projectId, channelId } = await createNostrChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/nostr/connect`

            const badKey = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody(['wss://relay.damus.io'], { privateKey: 'f'.repeat(64) }),
            })
            expect(badKey.status).toBe(400)
            expect(await badKey.json()).toMatchObject({
                error: { code: 'invalid_private_key' },
            })

            const badRelays = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody(['wss://10.0.0.5']),
            })
            expect(badRelays.status).toBe(400)
            expect(await badRelays.json()).toMatchObject({
                error: { code: 'invalid_relays' },
            })

            const tooMany = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody(
                    Array.from({ length: 11 }, (_, index) => `wss://relay${index}.example.com`)
                ),
            })
            // The request contract caps the relay list at ten addresses.
            expect(tooMany.status).toBe(422)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reports unavailable relays as a provider error instead of invalid credentials', async () => {
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch: () => new Response('Not a relay', { status: 503 }),
        })
        running.push(() => {
            void server.stop(true)
        })
        const { app, database } = await createFixture(
            nostrPublisherOptions(`ws://127.0.0.1:${server.port}`)
        )

        try {
            const cookie = await signUp(app, 'nostr-unreachable@postdot.local')
            const { projectId, channelId } = await createNostrChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/nostr/connect`,
                cookie,
                { method: 'POST', body: connectBody([`ws://127.0.0.1:${server.port}`]) }
            )

            expect(response.status).toBe(503)
            expect(await response.json()).toMatchObject({
                error: { code: 'provider_unavailable' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a loopback relay when no operator rule allows private destinations', async () => {
        const relay = startRelay()
        const { app, database } = await createFixture({
            timeoutMs: 2_000,
            profileLookupTimeoutMs: 200,
        })

        try {
            const cookie = await signUp(app, 'nostr-loopback@postdot.local')
            const { projectId, channelId } = await createNostrChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/nostr/connect`,
                cookie,
                { method: 'POST', body: connectBody([relay]) }
            )

            // A relay socket is not an HTTP request, so the default installation
            // opens no loopback connection at all instead of trusting the name. The
            // policy judges the resolved address, so a destination outside every
            // rule is refused even though the relay set itself is well formed.
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ error: { code: 'invalid_relays' } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a loopback relay when the operator rule names a different port', async () => {
        const relay = startRelay()
        const relayPort = Number(new URL(relay).port)
        const { app, database } = await createFixture({
            timeoutMs: 2_000,
            profileLookupTimeoutMs: 200,
            privateDestinations: [
                { kind: 'cidr', cidr: '127.0.0.0/8', port: relayPort + 1, schemes: ['http'] },
            ],
        })

        try {
            const cookie = await signUp(app, 'nostr-wrong-port@postdot.local')
            const { projectId, channelId } = await createNostrChannel(app, cookie)
            const response = await jsonRequest(
                app,
                `/api/projects/${projectId}/channels/${channelId}/publisher/nostr/connect`,
                cookie,
                { method: 'POST', body: connectBody([relay]) }
            )

            // Configuring private destinations for one port must not admit a
            // relay on another: each rule names its own destination.
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ error: { code: 'invalid_relays' } })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a second active publisher for the same channel', async () => {
        const relay = startRelay()
        const { app, database } = await createFixture(nostrPublisherOptions(relay))

        try {
            const cookie = await signUp(app, 'nostr-duplicate@postdot.local')
            const { projectId, channelId } = await createNostrChannel(app, cookie)
            const path = `/api/projects/${projectId}/channels/${channelId}/publisher/nostr/connect`

            const first = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody([relay]),
            })
            expect(first.status).toBe(200)

            const second = await jsonRequest(app, path, cookie, {
                method: 'POST',
                body: connectBody([relay]),
            })
            expect(second.status).toBe(409)
            expect(await second.json()).toMatchObject({ error: { code: 'publisher_exists' } })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
