import { describe, expect, it } from 'bun:test'
import { isIP } from 'node:net'

import { createAuth } from '@postdot/auth'
import type { PrivateDestinationRule, ResolvedNetworkAddress } from '@postdot/custom-http'
import { createAccessStore, createWebhookStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const authSecret = 'postdot-test-secret-with-at-least-32-characters'
const publisherEncryptionKey = new Uint8Array(32).fill(7)

const publicAddress: readonly ResolvedNetworkAddress[] = [{ address: '93.184.216.34', family: 4 }]

async function createFixture(
    options: {
        readonly privateDestinations?: readonly PrivateDestinationRule[]
        readonly resolveHostname?: (hostname: string) => Promise<readonly ResolvedNetworkAddress[]>
        readonly now?: () => number
    } = {}
) {
    let currentTime = 1_800_000_000_000
    const now = options.now ?? (() => currentTime)
    const database = (await openTestDatabase()).database
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey,
        publisherEncryptionKeyId: 'test-v1',
        now,
    })
    const access = createAccessStore(database, { now })
    const webhooks = createWebhookStore(database, {
        cipher: publisher.webhookSecretCipher,
        now,
    })
    const auth = createAuth(database, {
        baseURL,
        secret: authSecret,
        access,
        allowAdditionalSignups: true,
    })
    const resolveHostname =
        options.resolveHostname ??
        (async (hostname: string): Promise<readonly ResolvedNetworkAddress[]> => {
            const ipFamily = isIP(hostname)
            if (ipFamily === 4 || ipFamily === 6) {
                return [{ address: hostname, family: ipFamily }]
            }
            if (hostname === 'hooks.example.test' || hostname === 'updated.example.test') {
                return publicAddress
            }
            if (hostname === 'private-hook.internal') {
                return [{ address: '10.0.0.42', family: 4 }]
            }
            if (hostname === 'loopback.internal') {
                return [{ address: '127.0.0.1', family: 4 }]
            }
            if (hostname === 'linklocal.internal') {
                return [{ address: '169.254.1.10', family: 4 }]
            }
            if (hostname === 'metadata.internal') {
                return [{ address: '169.254.169.254', family: 4 }]
            }
            return publicAddress
        })

    const app = createApp({
        auth,
        access,
        database,
        publisher,
        webhooks,
        webhookPrivateDestinations: options.privateDestinations,
        webhookResolveHostname: resolveHostname,
        manualStore: { now },
    })

    return {
        access,
        app,
        database,
        webhooks,
        advanceTime(ms: number) {
            currentTime += ms
        },
        now,
    }
}

async function signUp(app: ReturnType<typeof createApp>, email: string, name = 'Webhook User') {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name,
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    expect(response.status).toBe(200)
    return response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
}

async function sessionRequest(
    app: ReturnType<typeof createApp>,
    path: string,
    cookie: string,
    init: RequestInit = {}
) {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
}

async function bearerRequest(
    app: ReturnType<typeof createApp>,
    path: string,
    token: string,
    init: RequestInit = {}
) {
    const headers = new Headers(init.headers)
    headers.set('authorization', `Bearer ${token}`)
    if (init.body !== undefined) headers.set('content-type', 'application/json')
    return app.handle(new Request(`${baseURL}${path}`, { ...init, headers }))
}

async function createProject(app: ReturnType<typeof createApp>, cookie: string, name: string) {
    const response = await sessionRequest(app, '/api/projects', cookie, {
        method: 'POST',
        body: JSON.stringify({ name, timezone: 'UTC' }),
    })
    expect(response.status).toBe(201)
    return ((await response.json()) as { project: { id: string } }).project.id
}

async function createApiKey(
    app: ReturnType<typeof createApp>,
    cookie: string,
    body: {
        readonly name: string
        readonly projectIds: readonly string[] | null
        readonly actionAccess: readonly string[] | null
    }
) {
    const response = await sessionRequest(app, '/api/api-keys', cookie, {
        method: 'POST',
        body: JSON.stringify(body),
    })
    expect(response.status).toBe(201)
    return ((await response.json()) as { token: string }).token
}

async function userIdByEmail(
    database: Awaited<ReturnType<typeof openTestDatabase>>['database'],
    email: string
) {
    const row = await database.sql
        .statement<{ id: string }, [string]>('select id from "user" where email = ?1')
        .get(email)
    if (row === null) throw new Error(`Missing user ${email}`)
    return row.id
}

describe('project webhook subscription routes', () => {
    it('supports full subscription CRUD, secret rotation, pause/resume, and delivery history without leaking stored secrets', async () => {
        const fixture = await createFixture()
        const { app, database, webhooks, advanceTime, now } = fixture
        try {
            const ownerCookie = await signUp(app, 'owner@postdot.local', 'Owner')
            const projectId = await createProject(app, ownerCookie, 'Webhook Project')

            // Create a channel and post first so the project journal has a non-zero max sequence.
            const channelResponse = await sessionRequest(
                app,
                `/api/projects/${projectId}/channels`,
                ownerCookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        name: 'Manual Desk',
                        kind: 'manual',
                    }),
                }
            )
            expect(channelResponse.status).toBe(201)
            const channelId = ((await channelResponse.json()) as { channel: { id: string } })
                .channel.id

            const postResponse = await sessionRequest(
                app,
                `/api/projects/${projectId}/posts`,
                ownerCookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        title: 'Existing Post',
                        sourceContent: {
                            body: {
                                text: 'Already in journal before webhook subscription.',
                                format: 'plain_text',
                            },
                            media: [],
                        },
                        publications: [
                            {
                                channelId,
                                deliveryMode: 'manual',
                                targetContent: {
                                    body: 'Already in journal before webhook subscription.',
                                    media: [],
                                },
                            },
                        ],
                    }),
                }
            )
            expect(postResponse.status).toBe(201)

            // Create webhook subscription: returns secret once and initializes cursor at current max sequence.
            const createRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks`,
                ownerCookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        url: 'https://hooks.example.test/postdot?source=studio',
                        events: ['publication.published', 'publication.due'],
                    }),
                }
            )
            expect(createRes.status).toBe(201)
            const created = (await createRes.json()) as {
                webhook: Record<string, unknown>
                secret: string
            }
            expect(created.secret).toMatch(/^whsec_[A-Za-z0-9_-]{40,}$/)
            expect(created.webhook.projectId).toBe(projectId)
            expect(created.webhook.url).toBe('https://hooks.example.test/postdot?source=studio')
            expect(created.webhook.events).toEqual(['publication.published', 'publication.due'])
            expect(created.webhook.state).toBe('active')
            expect(created.webhook.pausedReason).toBeNull()
            expect(Number(created.webhook.cursorSequence)).toBeGreaterThan(0)
            expect(created.webhook.secretVersion).toBe(1)
            expect(created.webhook.previousSecretExpiresAt).toBeNull()
            expect('secret' in created.webhook).toBe(false)

            const webhookId = String(created.webhook.id)

            // List does not expose the secret.
            const listRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks`,
                ownerCookie
            )
            expect(listRes.status).toBe(200)
            const listed = (await listRes.json()) as { webhooks: Record<string, unknown>[] }
            expect(listed.webhooks).toHaveLength(1)
            expect(listed.webhooks[0]?.id).toBe(webhookId)
            expect('secret' in (listed.webhooks[0] ?? {})).toBe(false)

            // Get does not expose the secret.
            const getRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks/${webhookId}`,
                ownerCookie
            )
            expect(getRes.status).toBe(200)
            const fetched = (await getRes.json()) as { webhook: Record<string, unknown> }
            expect(fetched.webhook.id).toBe(webhookId)
            expect('secret' in fetched.webhook).toBe(false)

            // Update URL and events.
            const updateRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks/${webhookId}`,
                ownerCookie,
                {
                    method: 'PATCH',
                    body: JSON.stringify({
                        url: 'https://updated.example.test/receiver',
                        events: ['post.created', 'publication.failed'],
                    }),
                }
            )
            expect(updateRes.status).toBe(200)
            const updated = (await updateRes.json()) as { webhook: Record<string, unknown> }
            expect(updated.webhook.url).toBe('https://updated.example.test/receiver')
            expect(updated.webhook.events).toEqual(['post.created', 'publication.failed'])
            expect('secret' in updated.webhook).toBe(false)

            // Pause with reason.
            const pauseRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks/${webhookId}/pause`,
                ownerCookie,
                {
                    method: 'POST',
                    body: JSON.stringify({ reason: 'Receiver maintenance' }),
                }
            )
            expect(pauseRes.status).toBe(200)
            const paused = (await pauseRes.json()) as { webhook: Record<string, unknown> }
            expect(paused.webhook.state).toBe('paused')
            expect(paused.webhook.pausedReason).toBe('Receiver maintenance')
            expect(paused.webhook.cursorSequence).toBe(created.webhook.cursorSequence)

            // Resume clears pausedReason and preserves cursor.
            const resumeRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks/${webhookId}/resume`,
                ownerCookie,
                { method: 'POST' }
            )
            expect(resumeRes.status).toBe(200)
            const resumed = (await resumeRes.json()) as { webhook: Record<string, unknown> }
            expect(resumed.webhook.state).toBe('active')
            expect(resumed.webhook.pausedReason).toBeNull()
            expect(resumed.webhook.cursorSequence).toBe(created.webhook.cursorSequence)

            // Rotate secret: returns new secret once and sets 24h expiry for previous secret.
            advanceTime(5_000)
            const expectedExpiry = now() + 24 * 60 * 60 * 1000
            const rotateRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks/${webhookId}/rotate-secret`,
                ownerCookie,
                { method: 'POST' }
            )
            expect(rotateRes.status).toBe(200)
            const rotated = (await rotateRes.json()) as {
                webhook: Record<string, unknown>
                secret: string
                previousSecretExpiresAt: number
            }
            expect(rotated.secret).toMatch(/^whsec_[A-Za-z0-9_-]{40,}$/)
            expect(rotated.secret).not.toBe(created.secret)
            expect(rotated.webhook.secretVersion).toBe(2)
            expect(rotated.previousSecretExpiresAt).toBe(expectedExpiry)
            expect(rotated.webhook.previousSecretExpiresAt).toBe(expectedExpiry)

            // Record two delivery attempts and inspect deliveries endpoint with limit.
            await webhooks.recordDelivery({
                projectId,
                subscriptionId: webhookId,
                eventId: 'evt-1',
                eventSequence: 10,
                eventType: 'post.created',
                attemptNumber: 1,
                status: 'retrying',
                responseStatus: 502,
                durationMs: 210,
                responseExcerpt: 'bad gateway',
                nextAttemptAt: now() + 60_000,
            })
            advanceTime(1_000)
            await webhooks.recordDelivery({
                projectId,
                subscriptionId: webhookId,
                eventId: 'evt-1',
                eventSequence: 10,
                eventType: 'post.created',
                attemptNumber: 2,
                status: 'delivered',
                responseStatus: 200,
                durationMs: 42,
                responseExcerpt: 'ok',
            })

            const deliveriesRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks/${webhookId}/deliveries?limit=1`,
                ownerCookie
            )
            expect(deliveriesRes.status).toBe(200)
            const deliveriesBody = (await deliveriesRes.json()) as {
                deliveries: Array<Record<string, unknown>>
            }
            expect(deliveriesBody.deliveries).toHaveLength(1)
            expect(deliveriesBody.deliveries[0]?.attemptNumber).toBe(2)
            expect(deliveriesBody.deliveries[0]?.status).toBe('delivered')
            expect(deliveriesBody.deliveries[0]?.responseStatus).toBe(200)

            // Delete removes subscription.
            const deleteRes = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks/${webhookId}`,
                ownerCookie,
                { method: 'DELETE' }
            )
            expect(deleteRes.status).toBe(200)
            expect(await deleteRes.json()).toEqual({ deleted: true })

            const afterDelete = await sessionRequest(
                app,
                `/api/projects/${projectId}/webhooks/${webhookId}`,
                ownerCookie
            )
            expect(afterDelete.status).toBe(404)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('enforces custom HTTP endpoint authorization rules and honors privateDestinations', async () => {
        const defaultFixture = await createFixture()
        try {
            const cookie = await signUp(defaultFixture.app, 'policy@postdot.local', 'Policy Owner')
            const projectId = await createProject(defaultFixture.app, cookie, 'Policy Project')

            const disallowedCases: readonly [string, string][] = [
                ['http://hooks.example.test/events', 'network_policy_denied'],
                ['https://127.0.0.1/events', 'network_policy_denied'],
                ['https://[::1]/events', 'network_policy_denied'],
                ['https://10.0.0.5/events', 'network_policy_denied'],
                ['https://192.168.1.20/events', 'network_policy_denied'],
                ['https://169.254.1.10/events', 'network_policy_denied'],
                ['https://169.254.169.254/latest/meta-data', 'network_policy_denied'],
                ['https://private-hook.internal/events', 'network_policy_denied'],
                ['https://loopback.internal/events', 'network_policy_denied'],
                ['https://linklocal.internal/events', 'network_policy_denied'],
                ['https://metadata.internal/events', 'network_policy_denied'],
                ['https://user:pass@hooks.example.test/events', 'invalid_webhook_url'],
                ['https://hooks.example.test/events#fragment', 'invalid_webhook_url'],
                ['ftp://hooks.example.test/events', 'invalid_webhook_url'],
            ]

            for (const [url, expectedCode] of disallowedCases) {
                const res = await sessionRequest(
                    defaultFixture.app,
                    `/api/projects/${projectId}/webhooks`,
                    cookie,
                    {
                        method: 'POST',
                        body: JSON.stringify({ url, events: ['post.created'] }),
                    }
                )
                expect(res.status).toBe(400)
                const body = (await res.json()) as { error: { code: string } }
                expect(body.error.code).toBe(expectedCode)
            }
        } finally {
            await closeTestDatabase(defaultFixture.database)
        }

        // Instance with explicit privateDestinations allows matching private target, never metadata.
        const privateFixture = await createFixture({
            privateDestinations: [
                {
                    kind: 'hostname',
                    hostname: 'private-hook.internal',
                    port: 8443,
                    schemes: ['https'],
                },
                {
                    kind: 'cidr',
                    cidr: '127.0.0.1/32',
                    port: 8787,
                    schemes: ['http'],
                },
            ],
        })
        try {
            const cookie = await signUp(
                privateFixture.app,
                'private-owner@postdot.local',
                'Private Owner'
            )
            const projectId = await createProject(privateFixture.app, cookie, 'Private Project')

            const allowedPrivate = await sessionRequest(
                privateFixture.app,
                `/api/projects/${projectId}/webhooks`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        url: 'https://private-hook.internal:8443/webhooks/postdot',
                        events: ['publication.published'],
                    }),
                }
            )
            expect(allowedPrivate.status).toBe(201)

            const allowedLoopback = await sessionRequest(
                privateFixture.app,
                `/api/projects/${projectId}/webhooks`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        url: 'http://127.0.0.1:8787/local-hook',
                        events: ['publication.due'],
                    }),
                }
            )
            expect(allowedLoopback.status).toBe(201)

            // Wrong port is still denied.
            const wrongPort = await sessionRequest(
                privateFixture.app,
                `/api/projects/${projectId}/webhooks`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        url: 'https://private-hook.internal:9443/webhooks/postdot',
                        events: ['publication.published'],
                    }),
                }
            )
            expect(wrongPort.status).toBe(400)

            // Metadata endpoint is always denied even with privateDestinations configured.
            const metadataDenied = await sessionRequest(
                privateFixture.app,
                `/api/projects/${projectId}/webhooks`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        url: 'https://169.254.169.254/latest/meta-data',
                        events: ['publication.published'],
                    }),
                }
            )
            expect(metadataDenied.status).toBe(400)
        } finally {
            await closeTestDatabase(privateFixture.database)
        }
    })

    it('restricts sessions to project owners and API keys to webhook:manage scoped to the project', async () => {
        const fixture = await createFixture()
        const { access, app, database } = fixture
        try {
            const ownerCookie = await signUp(app, 'admin-owner@postdot.local', 'Owner')
            const editorCookie = await signUp(app, 'editor@postdot.local', 'Editor')
            const editorUserId = await userIdByEmail(database, 'editor@postdot.local')

            const projectA = await createProject(app, ownerCookie, 'Project A')
            const projectB = await createProject(app, ownerCookie, 'Project B')

            // Grant editor access on Project A (not owner).
            await access.grantProjectUserAccess({
                projectId: projectA,
                userId: editorUserId,
                role: 'editor',
            })

            // Editor session is forbidden on webhook routes.
            const editorList = await sessionRequest(
                app,
                `/api/projects/${projectA}/webhooks`,
                editorCookie
            )
            expect(editorList.status).toBe(403)
            const editorCreate = await sessionRequest(
                app,
                `/api/projects/${projectA}/webhooks`,
                editorCookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        url: 'https://hooks.example.test/editor',
                        events: ['post.created'],
                    }),
                }
            )
            expect(editorCreate.status).toBe(403)

            // Owner API key WITHOUT webhook:manage is forbidden.
            const readManageKey = await createApiKey(app, ownerCookie, {
                name: 'No Webhook Capability',
                projectIds: [projectA],
                actionAccess: ['project:read', 'project:manage'],
            })
            const noCapRes = await bearerRequest(
                app,
                `/api/projects/${projectA}/webhooks`,
                readManageKey
            )
            expect(noCapRes.status).toBe(403)
            expect(((await noCapRes.json()) as { error: { code: string } }).error.code).toBe(
                'insufficient_api_key_permissions'
            )

            // Owner API key WITH webhook:manage scoped to Project A works on Project A, not Project B.
            const webhookKey = await createApiKey(app, ownerCookie, {
                name: 'Webhook Manager',
                projectIds: [projectA],
                actionAccess: ['webhook:manage'],
            })
            const keyCreate = await bearerRequest(
                app,
                `/api/projects/${projectA}/webhooks`,
                webhookKey,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        url: 'https://hooks.example.test/from-key',
                        events: ['publication.published'],
                    }),
                }
            )
            expect(keyCreate.status).toBe(201)
            const createdByKey = (await keyCreate.json()) as {
                webhook: { id: string }
                secret: string
            }
            expect(createdByKey.secret).toMatch(/^whsec_/)

            const wrongProjectRes = await bearerRequest(
                app,
                `/api/projects/${projectB}/webhooks`,
                webhookKey
            )
            expect(wrongProjectRes.status).toBe(404)

            // Editor API key WITH webhook:manage still fails live owner role intersection.
            const editorWebhookKey = await createApiKey(app, editorCookie, {
                name: 'Editor Webhook Key',
                projectIds: [projectA],
                actionAccess: ['webhook:manage'],
            })
            const editorKeyList = await bearerRequest(
                app,
                `/api/projects/${projectA}/webhooks`,
                editorWebhookKey
            )
            expect(editorKeyList.status).toBe(403)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
