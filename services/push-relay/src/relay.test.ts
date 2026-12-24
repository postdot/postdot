import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The server's own encryption: an example written here once passed where a real one did not.
import { encryptPushNotification } from '../../../apps/api/src/modules/notifications/push-crypto.ts'
import { encodeBase64Url, sha256Hex } from './crypto.ts'
import { handleFetch, maxPushBodyBytes, type Env } from './relay.ts'

// A thin D1 adapter over a real SQLite database: the Worker SQL runs
// unmodified, so a schema or query mistake fails here instead of in D1.
class FakeStatement {
    constructor(
        private readonly statement: ReturnType<Database['query']>,
        private readonly values: readonly (string | number)[] = []
    ) {}

    bind(...values: (string | number)[]): FakeStatement {
        return new FakeStatement(this.statement, values)
    }

    async run(): Promise<{ meta: { changes: number } }> {
        const result = this.statement.run(...this.values)
        return { meta: { changes: result.changes } }
    }

    async first<T>(): Promise<T | null> {
        return (this.statement.get(...this.values) as T | undefined) ?? null
    }

    async all<T>(): Promise<{ results: T[] }> {
        return { results: this.statement.all(...this.values) as T[] }
    }
}

class FakeDatabase {
    constructor(private readonly database: Database) {}

    prepare(query: string): FakeStatement {
        return new FakeStatement(this.database.query(query))
    }
}

function pemFromDer(label: string, der: Uint8Array): string {
    const base64 = encodeBase64Url(der).replaceAll('-', '+').replaceAll('_', '/')
    const lines = base64.match(/.{1,64}/g) ?? []
    return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`
}

async function makeServiceAccountPem(): Promise<string> {
    const key = await crypto.subtle.generateKey(
        {
            name: 'RSASSA-PKCS1-v1_5',
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: 'SHA-256',
        },
        true,
        ['sign', 'verify']
    )
    const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', key.privateKey))
    return pemFromDer('PRIVATE KEY', der)
}

async function makeApnsPem(): Promise<string> {
    const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
        'sign',
        'verify',
    ])
    const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', key.privateKey))
    return pemFromDer('PRIVATE KEY', der)
}

interface RecordedCall {
    readonly url: string
    readonly method: string
    readonly headers: Record<string, string>
    readonly body: string
}

let nonceCounter = 0
function nextNonce(): string {
    nonceCounter += 1
    return `nonce-${nonceCounter.toString().padStart(8, '0')}-test`
}

async function sealed() {
    const device = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
        'deriveBits',
    ])
    const publicKey = await crypto.subtle.exportKey('spki', (device as CryptoKeyPair).publicKey)
    return encryptPushNotification(encodeBase64Url(new Uint8Array(publicKey as ArrayBuffer)), {
        title: 'Published',
        body: 'Low tide',
        url: 'https://example.test/',
        severity: 'success',
        kind: 'published',
    })
}

it('the entry exports a handler and nothing else, or the Worker does not start', async () => {
    const entry = await import('./index.ts')
    expect(Object.keys(entry)).toEqual(['default'])
})

const envelope = await sealed()

describe('push relay', () => {
    let database: Database
    let env: Env
    let privateKey: CryptoKey
    let publicKeyBase64Url: string
    const installationId = '11111111-2222-4333-8444-555555555555'
    let calls: RecordedCall[]
    let fcmSendStatus: number
    let fcmSendBody: string
    let apnsSendStatus: number
    let apnsSendBody: string

    async function sign(
        body: string,
        options: {
            readonly nonce?: string
            readonly timestamp?: string
            readonly key?: CryptoKey
            readonly installation?: string
        } = {}
    ): Promise<Record<string, string>> {
        const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000))
        const nonce = options.nonce ?? nextNonce()
        const hash = await sha256Hex(body)
        const signature = await crypto.subtle.sign(
            'Ed25519',
            options.key ?? privateKey,
            new TextEncoder().encode(`${timestamp}.${nonce}.${hash}`)
        )
        return {
            'x-postdot-installation': options.installation ?? installationId,
            'x-postdot-timestamp': timestamp,
            'x-postdot-nonce': nonce,
            'x-postdot-signature': encodeBase64Url(new Uint8Array(signature)),
        }
    }

    async function fakeFetch(input: string | URL, init?: RequestInit): Promise<Response> {
        const url = String(input)
        const headers: Record<string, string> = {}
        for (const [key, value] of Object.entries((init?.headers ?? {}) as Record<string, string>))
            headers[key] = value
        const body = typeof init?.body === 'string' ? init.body : ''
        calls.push({ url, method: init?.method ?? 'GET', headers, body })
        if (url === 'https://oauth2.googleapis.com/token') {
            return Response.json({ access_token: 'test-access-token', expires_in: 3600 })
        }
        if (url.startsWith('https://fcm.googleapis.com/')) {
            return new Response(fcmSendBody, {
                status: fcmSendStatus,
                headers: { 'content-type': 'application/json', 'apns-id': 'unused' },
            })
        }
        if (url.includes('push.apple.com/')) {
            return new Response(apnsSendBody, {
                status: apnsSendStatus,
                headers: { 'content-type': 'application/json', 'apns-id': 'apns-test-id' },
            })
        }
        throw new Error(`unexpected fetch ${url}`)
    }

    async function registerInstallation(): Promise<Response> {
        const body = JSON.stringify({ installationId, publicKey: publicKeyBase64Url })
        return handleFetch(
            new Request('https://push.test/v1/installations', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(await sign(body)) },
                body,
            }),
            env,
            fakeFetch
        )
    }

    beforeEach(async () => {
        database = new Database(':memory:')
        for (const migration of ['0001_installations.sql', '0002_binding_expiry_rotation.sql']) {
            database.exec(readFileSync(join(import.meta.dir, '../migrations', migration), 'utf8'))
        }
        const keyPair = (await crypto.subtle.generateKey('Ed25519', true, [
            'sign',
            'verify',
        ])) as CryptoKeyPair
        privateKey = keyPair.privateKey
        publicKeyBase64Url = encodeBase64Url(
            new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey))
        )
        calls = []
        fcmSendStatus = 200
        fcmSendBody = JSON.stringify({ name: 'projects/test/messages/abc' })
        apnsSendStatus = 200
        apnsSendBody = ''
        env = {
            DB: new FakeDatabase(database) as unknown as D1Database,
            FCM_PROJECT_ID: 'test-project',
            FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({
                client_email: 'relay@test-project.iam.gserviceaccount.com',
                private_key: await makeServiceAccountPem(),
                token_uri: 'https://oauth2.googleapis.com/token',
            }),
            APNS_KEY_ID: 'key-1a2b3c',
            APNS_TEAM_ID: 'team-1a2b3c',
            APNS_BUNDLE_ID: 'app.postdot.mobile',
            APNS_PRIVATE_KEY_P8: await makeApnsPem(),
        }
    })

    afterEach(() => {
        database.close()
    })

    it('answers health without auth', async () => {
        const response = await handleFetch(new Request('https://push.test/health'), env, fakeFetch)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true })
    })

    it('registers an installation once and refuses a key change', async () => {
        expect((await registerInstallation()).status).toBe(200)
        // Same key again with a fresh nonce stays fine.
        expect((await registerInstallation()).status).toBe(200)
        // A different key for the same id conflicts.
        const other = (await crypto.subtle.generateKey('Ed25519', true, [
            'sign',
            'verify',
        ])) as CryptoKeyPair
        const otherPublic = encodeBase64Url(
            new Uint8Array(await crypto.subtle.exportKey('raw', other.publicKey))
        )
        const body = JSON.stringify({ installationId, publicKey: otherPublic })
        const response = await handleFetch(
            new Request('https://push.test/v1/installations', {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    ...(await sign(body, { key: other.privateKey })),
                },
                body,
            }),
            env,
            fakeFetch
        )
        expect(response.status).toBe(409)
        expect(await response.json()).toEqual({ error: 'installation_conflict' })
    })

    it('forwards Android ciphertext to FCM as a high-priority data message', async () => {
        await registerInstallation()
        const ciphertext = envelope
        const body = JSON.stringify({
            platform: 'android',
            token: 'fcm-device-token',
            ciphertext,
            urgency: 'high',
            collapseId: 'publication-failed-1',
        })
        const response = await handleFetch(
            new Request('https://push.test/v1/push', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(await sign(body)) },
                body,
            }),
            env,
            fakeFetch
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            ok: true,
            provider: 'fcm',
            messageId: 'projects/test/messages/abc',
        })
        const send = calls.find(call =>
            call.url.startsWith('https://fcm.googleapis.com/v1/projects/')
        )
        expect(send).toBeDefined()
        const parsed = JSON.parse(send!.body) as { message: Record<string, unknown> }
        expect(parsed.message.token).toBe('fcm-device-token')
        expect(parsed.message.data).toEqual({ ciphertext, v: '1' })
        expect(parsed.message.notification).toBeUndefined()
        const android = parsed.message.android as Record<string, unknown>
        expect(android.priority).toBe('HIGH')
        expect(android.collapse_key).toBe('publication-failed-1')
        expect(send!.headers.authorization).toBe('Bearer test-access-token')
    })

    it('forwards iOS ciphertext to APNs with mutable-content for the extension', async () => {
        await registerInstallation()
        const ciphertext = envelope
        const body = JSON.stringify({
            platform: 'ios',
            token: 'apns-device-token',
            ciphertext,
            urgency: 'high',
            collapseId: 'publication-failed-1',
        })
        const response = await handleFetch(
            new Request('https://push.test/v1/push', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(await sign(body)) },
                body,
            }),
            env,
            fakeFetch
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            ok: true,
            provider: 'apns',
            messageId: 'apns-test-id',
        })
        const send = calls.find(call => call.url.startsWith('https://api.push.apple.com/'))
        expect(send).toBeDefined()
        expect(send!.headers['apns-topic']).toBe('app.postdot.mobile')
        expect(send!.headers['apns-priority']).toBe('10')
        const parsed = JSON.parse(send!.body) as {
            aps: Record<string, unknown>
            ciphertext: string
        }
        expect(parsed.aps['mutable-content']).toBe(1)
        expect(parsed.ciphertext).toBe(ciphertext)
        const alert = parsed.aps.alert as Record<string, unknown>
        expect(alert.title).toBe('')
        expect(alert.body).toBe('')
    })

    async function pushRequest(
        bodyObject: Record<string, unknown>,
        signOptions: Parameters<typeof sign>[1] = {}
    ): Promise<Response> {
        const body = JSON.stringify(bodyObject)
        return handleFetch(
            new Request('https://push.test/v1/push', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(await sign(body, signOptions)) },
                body,
            }),
            env,
            fakeFetch
        )
    }

    const androidBody = () => ({
        platform: 'android',
        token: 'fcm-device-token',
        ciphertext: envelope,
        urgency: 'high',
    })

    it('refuses unknown installations, bad signatures, replays and stale timestamps', async () => {
        await registerInstallation()
        // Unknown installation id.
        const unknown = await pushRequest(androidBody(), {
            installation: '99999999-8888-4777-8666-555555555555',
        })
        expect(unknown.status).toBe(401)
        expect(await unknown.json()).toEqual({ error: 'unknown_installation' })
        // Signature from a different key.
        const other = (await crypto.subtle.generateKey('Ed25519', true, [
            'sign',
            'verify',
        ])) as CryptoKeyPair
        const forged = await pushRequest(androidBody(), { key: other.privateKey })
        expect(forged.status).toBe(401)
        expect(await forged.json()).toEqual({ error: 'invalid_signature' })
        // Stale timestamp.
        const stale = await pushRequest(androidBody(), {
            timestamp: String(Math.floor(Date.now() / 1000) - 3600),
        })
        expect(stale.status).toBe(401)
        expect(await stale.json()).toEqual({ error: 'stale_timestamp' })
        // Replay: same nonce twice, second use refused.
        const nonce = nextNonce()
        expect((await pushRequest(androidBody(), { nonce })).status).toBe(200)
        const replay = await pushRequest(androidBody(), { nonce })
        expect(replay.status).toBe(401)
        expect(await replay.json()).toEqual({ error: 'replay_detected' })
    })

    it('maps FCM and APNs invalid-token answers to 410', async () => {
        await registerInstallation()
        fcmSendStatus = 404
        fcmSendBody = JSON.stringify({
            error: { status: 'UNREGISTERED', message: 'token gone' },
        })
        const fcm = await pushRequest(androidBody())
        expect(fcm.status).toBe(410)
        expect(await fcm.json()).toEqual({ error: 'invalid_token' })

        apnsSendStatus = 410
        apnsSendBody = JSON.stringify({ reason: 'Unregistered' })
        const apns = await pushRequest({ ...androidBody(), platform: 'ios', token: 'apns-token' })
        expect(apns.status).toBe(410)
    })

    it('maps provider outages to a retryable 502', async () => {
        await registerInstallation()
        fcmSendStatus = 503
        fcmSendBody = JSON.stringify({ error: { status: 'UNAVAILABLE' } })
        const response = await pushRequest(androidBody())
        expect(response.status).toBe(502)
        expect(await response.json()).toEqual({ error: 'provider_unavailable' })
    })

    it('enforces rate limits per installation', async () => {
        await registerInstallation()
        env = {
            ...env,
            INSTALLATION_RATE_LIMIT: {
                limit: async () => ({ success: false }),
            } as unknown as RateLimit,
        }
        const response = await pushRequest(androidBody())
        expect(response.status).toBe(429)
        expect(await response.json()).toEqual({ error: 'rate_limited' })
    })

    it('rejects oversized bodies and invalid shapes', async () => {
        await registerInstallation()
        const badPlatform = await pushRequest({ ...androidBody(), platform: 'web' })
        expect(badPlatform.status).toBe(400)
        const huge = 'x'.repeat(maxPushBodyBytes + 1)
        const response = await handleFetch(
            new Request('https://push.test/v1/push', {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(await sign(huge)) },
                body: huge,
            }),
            env,
            fakeFetch
        )
        expect(response.status).toBe(413)
    })

    it('answers 503 when the platform provider is not configured', async () => {
        await registerInstallation()
        env = { DB: env.DB }
        const response = await pushRequest(androidBody())
        expect(response.status).toBe(503)
        expect(await response.json()).toEqual({ error: 'provider_not_configured' })
    })

    it('sets a 28-day APNs expiration and honors the sandbox environment', async () => {
        await registerInstallation()
        const before = Math.floor(Date.now() / 1000)
        const body = { ...androidBody(), platform: 'ios', token: 'apns-token' }
        expect((await pushRequest(body)).status).toBe(200)
        const send = calls.find(call => call.url.startsWith('https://api.push.apple.com/'))
        expect(send).toBeDefined()
        const expiration = Number(send!.headers['apns-expiration'])
        expect(expiration).toBeGreaterThanOrEqual(before + 28 * 24 * 60 * 60 - 5)
        expect(expiration).toBeLessThanOrEqual(
            Math.floor(Date.now() / 1000) + 28 * 24 * 60 * 60 + 5
        )

        env = { ...env, APNS_ENVIRONMENT: 'sandbox' }
        expect((await pushRequest(body)).status).toBe(200)
        expect(calls.some(call => call.url.startsWith('https://api.sandbox.push.apple.com/'))).toBe(
            true
        )
    })

    it('only treats explicit FCM dead-token verdicts as invalid_token', async () => {
        await registerInstallation()
        fcmSendStatus = 400
        fcmSendBody = JSON.stringify({
            error: { code: 400, status: 'INVALID_ARGUMENT', message: 'bad collapse key' },
        })
        const generic = await pushRequest(androidBody())
        expect(generic.status).toBe(502)
        expect(await generic.json()).toEqual({ error: 'provider_rejected' })

        fcmSendBody = JSON.stringify({
            error: {
                code: 400,
                status: 'INVALID_ARGUMENT',
                message: 'Invalid registration token provided',
            },
        })
        const badToken = await pushRequest(androidBody())
        expect(badToken.status).toBe(410)

        fcmSendBody = JSON.stringify({
            error: { code: 404, status: 'UNREGISTERED', message: 'gone' },
        })
        fcmSendStatus = 404
        expect((await pushRequest(androidBody())).status).toBe(410)
    })

    it('enforces the per-device rate limit', async () => {
        await registerInstallation()
        env = {
            ...env,
            DEVICE_RATE_LIMIT: {
                limit: async () => ({ success: false }),
            } as unknown as RateLimit,
        }
        const response = await pushRequest(androidBody())
        expect(response.status).toBe(429)
    })

    it('rate-limits registration by source address', async () => {
        env = {
            ...env,
            IP_RATE_LIMIT: {
                limit: async () => ({ success: false }),
            } as unknown as RateLimit,
        }
        const body = JSON.stringify({ installationId, publicKey: publicKeyBase64Url })
        const response = await handleFetch(
            new Request('https://push.test/v1/installations', {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'cf-connecting-ip': '203.0.113.9',
                    ...(await sign(body)),
                },
                body,
            }),
            env,
            fakeFetch
        )
        expect(response.status).toBe(429)
    })

    it('lets a second installation push to a seen token (no binding)', async () => {
        await registerInstallation()
        expect((await pushRequest(androidBody())).status).toBe(200)
        // A second installation entirely: own key pair, own id, same token.
        const otherPair = (await crypto.subtle.generateKey('Ed25519', true, [
            'sign',
            'verify',
        ])) as CryptoKeyPair
        const otherId = '22222222-3333-4444-8555-666666666666'
        const otherPublic = encodeBase64Url(
            new Uint8Array(await crypto.subtle.exportKey('raw', otherPair.publicKey))
        )
        const registerBody = JSON.stringify({ installationId: otherId, publicKey: otherPublic })
        const registered = await handleFetch(
            new Request('https://push.test/v1/installations', {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    ...(await sign(registerBody, {
                        key: otherPair.privateKey,
                        installation: otherId,
                    })),
                },
                body: registerBody,
            }),
            env,
            fakeFetch
        )
        expect(registered.status).toBe(200)
        const foreign = await pushRequest(androidBody(), {
            key: otherPair.privateKey,
            installation: otherId,
        })
        // No binding: a second installation may push to the same token.
        // The per-token rate limit below is the abuse brake instead.
        expect(foreign.status).toBe(200)
        expect((await pushRequest(androidBody())).status).toBe(200)
    })

    it('prunes installations unused for 90 days only after authentication', async () => {
        await registerInstallation()
        const day = 24 * 60 * 60 * 1000
        const staleTime = Date.now() - 91 * day
        const otherId = '33333333-4444-4555-8666-777777777777'
        database.exec(
            `insert into installations (installation_id, public_key, created_at, last_seen_at) values ('${otherId}', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', ${staleTime}, ${staleTime})`
        )
        const countOther = () =>
            (
                database
                    .query('select count(*) as n from installations where installation_id = ?')
                    .get(otherId) as { n: number }
            ).n
        // An unauthenticated push must not prune anything.
        const stranger = (await crypto.subtle.generateKey('Ed25519', true, [
            'sign',
            'verify',
        ])) as CryptoKeyPair
        expect((await pushRequest(androidBody(), { key: stranger.privateKey })).status).toBe(401)
        expect(countOther()).toBe(1)
        // An authenticated push prunes the stale installation.
        expect((await pushRequest(androidBody())).status).toBe(200)
        expect(countOther()).toBe(0)
        database.exec(
            `update installations set last_seen_at = ${staleTime}, created_at = ${staleTime}`
        )
        // The expired installation's own authenticated push still succeeds
        // once; pruning after it makes the next push unknown.
        expect((await pushRequest(androidBody())).status).toBe(200)
        const afterPrune = await pushRequest(androidBody())
        expect(afterPrune.status).toBe(401)
        expect(await afterPrune.json()).toEqual({ error: 'unknown_installation' })
        // Re-register so the nonce-prune tail below has a live installation.
        expect((await registerInstallation()).status).toBe(200)
        database.exec(
            `insert into installation_nonces (installation_id, nonce, created_at) values ('${installationId}', 'stale-nonce-0001', ${Date.now() - 3600_000})`
        )
        // Registering again prunes the stale nonce row.
        expect((await registerInstallation()).status).toBe(200)
        const row = database
            .query("select count(*) as n from installation_nonces where nonce like '%stale%'")
            .get() as { n: number }
        expect(row.n).toBe(0)
    })

    it('rotates an installation key only with proof from the old key', async () => {
        await registerInstallation()
        const nextPair = (await crypto.subtle.generateKey('Ed25519', true, [
            'sign',
            'verify',
        ])) as CryptoKeyPair
        const nextPublic = encodeBase64Url(
            new Uint8Array(await crypto.subtle.exportKey('raw', nextPair.publicKey))
        )
        const body = JSON.stringify({ installationId, publicKey: nextPublic })
        const rotate = async (proofKey: CryptoKey): Promise<Response> => {
            const timestamp = String(Math.floor(Date.now() / 1000))
            const nonce = nextNonce()
            const hash = await sha256Hex(body)
            const message = `${timestamp}.${nonce}.${hash}`
            const proofSignature = await crypto.subtle.sign(
                'Ed25519',
                proofKey,
                new TextEncoder().encode(`${message}.rotate`)
            )
            const newSignature = await crypto.subtle.sign(
                'Ed25519',
                nextPair.privateKey,
                new TextEncoder().encode(message)
            )
            return handleFetch(
                new Request('https://push.test/v1/installations', {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        'x-postdot-installation': installationId,
                        'x-postdot-timestamp': timestamp,
                        'x-postdot-nonce': nonce,
                        'x-postdot-signature': encodeBase64Url(new Uint8Array(newSignature)),
                        'x-postdot-rotation-proof': encodeBase64Url(new Uint8Array(proofSignature)),
                    },
                    body,
                }),
                env,
                fakeFetch
            )
        }
        // Proof from an unrelated key is refused.
        const stranger = (await crypto.subtle.generateKey('Ed25519', true, [
            'sign',
            'verify',
        ])) as CryptoKeyPair
        expect((await rotate(stranger.privateKey)).status).toBe(409)
        // Proof from the stored key rotates, and only the new key can push.
        expect((await rotate(privateKey)).status).toBe(200)
        expect((await pushRequest(androidBody())).status).toBe(401)
        expect((await pushRequest(androidBody(), { key: nextPair.privateKey })).status).toBe(200)
    })

    it('rejects ciphertext over the 2800-byte cap and invalid base64url lengths', async () => {
        await registerInstallation()
        const sized = (bytes: number) =>
            [...envelope.split('.').slice(0, 3), encodeBase64Url(new Uint8Array(bytes))].join('.')
        expect((await pushRequest({ ...androidBody(), ciphertext: sized(2800) })).status).not.toBe(
            400
        )
        const huge = sized(2800 + 1)
        expect((await pushRequest({ ...androidBody(), ciphertext: huge })).status).toBe(400)
        expect((await pushRequest({ ...androidBody(), ciphertext: 'abcde' })).status).toBe(400)
    })
})
