import { describe, expect, it } from 'bun:test'

import { DomainInvariantError } from '@postdot/core'

import { SecretCipherError } from './encrypted-secret-crypto'
import { createEventJournalStore, eventJournalCursorSequence } from './event-journal-store'
import { createManualStore } from './manual-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'
import { createWebhookSecretCipher } from './webhook-secret-crypto'
import {
    createWebhookStore,
    WEBHOOK_DELIVERY_HISTORY_LIMIT,
    WEBHOOK_RESPONSE_EXCERPT_MAX_BYTES,
    WEBHOOK_SECRET_ROTATION_WINDOW_MS,
} from './webhook-store'

const baseTime = 1_800_000_000_000

async function createFixture() {
    const database = (await openTestDatabase()).database
    let currentTime = baseTime
    let nextId = 0
    const createId = () => `wh-id-${++nextId}`
    const workspaceId = await seedTestWorkspace(database)
    const manual = createManualStore(database, { createId, now: () => currentTime })
    const projectA = await manual.createProject({
        workspaceId,
        name: 'Project Alpha',
        subjectId: 'human-1',
        displayName: 'Owner One',
    })
    const projectB = await manual.createProject({
        workspaceId,
        name: 'Project Beta',
        subjectId: 'human-2',
        displayName: 'Owner Two',
    })
    const journal = createEventJournalStore(database, { createId })
    const cipher = createWebhookSecretCipher({
        keyId: 'webhook-test-v1',
        key: new Uint8Array(32).fill(9),
    })
    const webhooks = createWebhookStore(database, {
        cipher,
        createId,
        now: () => currentTime,
    })

    return {
        database,
        projectA,
        projectB,
        journal,
        webhooks,
        setNow(value: number) {
            currentTime = value
        },
        advanceNow(deltaMs: number) {
            currentTime += deltaMs
        },
    }
}

describe('webhook subscription store', () => {
    it('creates a subscription with encrypted secret and initializes cursor at current project journal max sequence', async () => {
        const fixture = await createFixture()
        try {
            // Project A already has its project.created audit event; append two more events.
            const firstA = await fixture.journal.append({
                projectId: fixture.projectA.project.id,
                actorId: fixture.projectA.actor.id,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post-1' },
                payload: {},
                occurredAt: baseTime + 100,
            })
            const secondA = await fixture.journal.append({
                projectId: fixture.projectA.project.id,
                actorId: fixture.projectA.actor.id,
                name: 'publication.published',
                version: 1,
                subject: { type: 'publication', id: 'pub-1' },
                payload: {},
                occurredAt: baseTime + 200,
            })
            // Append an event to Project B afterwards; Project A's cursor must stay at Project A's max.
            await fixture.journal.append({
                projectId: fixture.projectB.project.id,
                actorId: fixture.projectB.actor.id,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post-b' },
                payload: {},
                occurredAt: baseTime + 300,
            })

            const expectedCursor = eventJournalCursorSequence(secondA.cursor)
            expect(expectedCursor).toBeGreaterThan(eventJournalCursorSequence(firstA.cursor))

            fixture.setNow(baseTime + 500)
            const created = await fixture.webhooks.create({
                projectId: fixture.projectA.project.id,
                subjectId: 'human-1',
                url: 'https://hooks.example.com/postdot',
                events: ['publication.due', 'publication.published', 'publication.due'],
            })

            expect(created).not.toBeNull()
            expect(created!.secret.startsWith('whsec_')).toBe(true)
            expect(created!.secret.length).toBeGreaterThan(40)
            expect(created!.subscription).toEqual({
                id: created!.subscription.id,
                projectId: fixture.projectA.project.id,
                url: 'https://hooks.example.com/postdot',
                events: ['publication.due', 'publication.published'],
                state: 'active',
                pausedReason: null,
                cursorSequence: expectedCursor,
                secretVersion: 1,
                previousSecretExpiresAt: null,
                createdByActorId: fixture.projectA.actor.id,
                updatedByActorId: fixture.projectA.actor.id,
                createdAt: baseTime + 500,
                updatedAt: baseTime + 500,
            })

            // Raw row stores encrypted bytes and never the plaintext secret.
            const rawRow = await fixture.database.sql
                .statement<
                    {
                        secretCiphertext: Uint8Array
                        secretNonce: Uint8Array
                        secretKeyId: string
                    },
                    [string]
                >(
                    `select secret_ciphertext as secretCiphertext,
                            secret_nonce as secretNonce,
                            secret_encryption_key_id as secretKeyId
                     from webhook_subscriptions where id = ?1`
                )
                .get(created!.subscription.id)
            expect(rawRow).not.toBeNull()
            expect(rawRow!.secretKeyId).toBe('webhook-test-v1')
            expect(rawRow!.secretNonce.byteLength).toBe(12)
            expect(Buffer.from(rawRow!.secretCiphertext).toString('utf8')).not.toContain(
                created!.secret
            )

            // Stored secret decrypts back to the returned plaintext secret.
            const signing = await fixture.webhooks.resolveSigningSecrets(
                fixture.projectA.project.id,
                created!.subscription.id
            )
            expect(signing).toEqual({
                current: created!.secret,
                previous: null,
                previousExpiresAt: null,
            })

            // get and list never include secrets and enforce project/actor boundaries.
            const fetched = await fixture.webhooks.get(
                fixture.projectA.project.id,
                created!.subscription.id,
                'human-1'
            )
            expect(fetched).toEqual(created!.subscription)
            expect('secret' in (fetched as unknown as Record<string, unknown>)).toBe(false)

            const listed = await fixture.webhooks.list(fixture.projectA.project.id, 'human-1')
            expect(listed).toEqual([created!.subscription])

            expect(
                await fixture.webhooks.get(
                    fixture.projectA.project.id,
                    created!.subscription.id,
                    'human-2'
                )
            ).toBeNull()
            expect(
                await fixture.webhooks.get(
                    fixture.projectB.project.id,
                    created!.subscription.id,
                    'human-2'
                )
            ).toBeNull()
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('updates URL and events, pauses and resumes while preserving cursor, and deletes with cascade', async () => {
        const fixture = await createFixture()
        try {
            const created = (await fixture.webhooks.create({
                projectId: fixture.projectA.project.id,
                subjectId: 'human-1',
                url: 'https://hooks.example.com/v1',
                events: ['post.created'],
            }))!

            fixture.advanceNow(1_000)
            const updated = await fixture.webhooks.update({
                projectId: fixture.projectA.project.id,
                subscriptionId: created.subscription.id,
                subjectId: 'human-1',
                url: 'https://hooks.example.com/v2',
                events: ['publication.scheduled', 'publication.failed'],
            })
            expect(updated?.url).toBe('https://hooks.example.com/v2')
            expect(updated?.events).toEqual(['publication.scheduled', 'publication.failed'])
            expect(updated?.updatedAt).toBe(baseTime + 1_000)

            await expect(
                fixture.webhooks.update({
                    projectId: fixture.projectA.project.id,
                    subscriptionId: created.subscription.id,
                    subjectId: 'human-1',
                })
            ).rejects.toBeInstanceOf(DomainInvariantError)

            await expect(
                fixture.webhooks.update({
                    projectId: fixture.projectA.project.id,
                    subscriptionId: created.subscription.id,
                    subjectId: 'human-1',
                    events: ['channel.created' as never],
                })
            ).rejects.toBeInstanceOf(DomainInvariantError)

            fixture.advanceNow(1_000)
            const paused = await fixture.webhooks.pause({
                projectId: fixture.projectA.project.id,
                subscriptionId: created.subscription.id,
                subjectId: 'human-1',
                reason: 'Endpoint maintenance',
            })
            expect(paused?.state).toBe('paused')
            expect(paused?.pausedReason).toBe('Endpoint maintenance')
            expect(paused?.cursorSequence).toBe(created.subscription.cursorSequence)

            fixture.advanceNow(1_000)
            const resumed = await fixture.webhooks.resume({
                projectId: fixture.projectA.project.id,
                subscriptionId: created.subscription.id,
                subjectId: 'human-1',
            })
            expect(resumed?.state).toBe('active')
            expect(resumed?.pausedReason).toBeNull()
            expect(resumed?.cursorSequence).toBe(created.subscription.cursorSequence)

            // Record a delivery, then delete subscription and confirm cascade.
            await fixture.webhooks.recordDelivery({
                projectId: fixture.projectA.project.id,
                subscriptionId: created.subscription.id,
                eventId: 'evt_1',
                eventSequence: 1,
                eventType: 'publication.failed',
                attemptNumber: 1,
                status: 'delivered',
                responseStatus: 200,
                durationMs: 42,
                responseExcerpt: 'ok',
            })
            await fixture.webhooks.recordDelivery({
                projectId: fixture.projectA.project.id,
                subscriptionId: created.subscription.id,
                eventId: 'evt_1',
                eventSequence: 1,
                eventType: 'publication.failed',
                attemptNumber: 2,
                status: 'failed',
                responseStatus: 500,
                manual: true,
            })
            const recorded = await fixture.webhooks.listDeliveries({
                projectId: fixture.projectA.project.id,
                subscriptionId: created.subscription.id,
                subjectId: 'human-1',
            })
            expect(
                recorded
                    ?.map(delivery => [delivery.attemptNumber, delivery.status, delivery.manual])
                    .sort()
            ).toEqual([
                [1, 'delivered', false],
                [2, 'failed', true],
            ])

            const deleted = await fixture.webhooks.delete(
                fixture.projectA.project.id,
                created.subscription.id,
                'human-1'
            )
            expect(deleted).toBe(true)
            expect(
                await fixture.webhooks.delete(
                    fixture.projectA.project.id,
                    created.subscription.id,
                    'human-1'
                )
            ).toBe(false)
            expect(
                await fixture.webhooks.listDeliveries({
                    projectId: fixture.projectA.project.id,
                    subscriptionId: created.subscription.id,
                    subjectId: 'human-1',
                })
            ).toBeNull()

            const remainingDeliveries = await fixture.database.sql
                .statement<{ count: number }, [string]>(
                    'select count(*) as count from webhook_deliveries where subscription_id = ?1'
                )
                .get(created.subscription.id)
            expect(remainingDeliveries?.count).toBe(0)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rotates secrets with a 24-hour grace window and rejects tampered ciphertext', async () => {
        const fixture = await createFixture()
        try {
            const created = (await fixture.webhooks.create({
                projectId: fixture.projectA.project.id,
                subjectId: 'human-1',
                url: 'https://hooks.example.com/rotate',
                events: ['publication.due'],
            }))!

            fixture.advanceNow(5_000)
            const rotated = await fixture.webhooks.rotateSecret({
                projectId: fixture.projectA.project.id,
                subscriptionId: created.subscription.id,
                subjectId: 'human-1',
            })
            expect(rotated).not.toBeNull()
            expect(rotated!.secret).not.toBe(created.secret)
            expect(rotated!.secret.startsWith('whsec_')).toBe(true)
            expect(rotated!.subscription.secretVersion).toBe(2)
            expect(rotated!.previousSecretExpiresAt).toBe(
                baseTime + 5_000 + WEBHOOK_SECRET_ROTATION_WINDOW_MS
            )
            expect(rotated!.subscription.previousSecretExpiresAt).toBe(
                rotated!.previousSecretExpiresAt
            )

            // Inside the 24h window: both current and previous secrets resolve.
            const duringGrace = await fixture.webhooks.resolveSigningSecrets(
                fixture.projectA.project.id,
                created.subscription.id,
                baseTime + 5_000 + 60_000
            )
            expect(duringGrace).toEqual({
                current: rotated!.secret,
                previous: created.secret,
                previousExpiresAt: rotated!.previousSecretExpiresAt,
            })

            // Once expired: previous secret is no longer returned.
            fixture.setNow(rotated!.previousSecretExpiresAt)
            const afterGrace = await fixture.webhooks.resolveSigningSecrets(
                fixture.projectA.project.id,
                created.subscription.id,
                rotated!.previousSecretExpiresAt
            )
            expect(afterGrace).toEqual({
                current: rotated!.secret,
                previous: null,
                previousExpiresAt: null,
            })
            const fetchedAfterGrace = await fixture.webhooks.get(
                fixture.projectA.project.id,
                created.subscription.id,
                'human-1'
            )
            expect(fetchedAfterGrace?.previousSecretExpiresAt).toBeNull()

            // Tampering with stored ciphertext fails AES-GCM authentication.
            const row = await fixture.database.sql
                .statement<{ secretCiphertext: Uint8Array }, [string]>(
                    'select secret_ciphertext as secretCiphertext from webhook_subscriptions where id = ?1'
                )
                .get(created.subscription.id)
            const tampered = Uint8Array.from(row!.secretCiphertext)
            tampered[0] = (tampered[0]! ^ 0xff) & 0xff
            await fixture.database.sql
                .statement<void, [Uint8Array, string]>(
                    'update webhook_subscriptions set secret_ciphertext = ?1 where id = ?2'
                )
                .run(tampered, created.subscription.id)

            await expect(
                fixture.webhooks.resolveSigningSecrets(
                    fixture.projectA.project.id,
                    created.subscription.id
                )
            ).rejects.toBeInstanceOf(SecretCipherError)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('truncates response excerpts to 1 KB UTF-8 bytes and prunes delivery history to the last 100 per subscription', async () => {
        const fixture = await createFixture()
        try {
            const sub1 = (await fixture.webhooks.create({
                projectId: fixture.projectA.project.id,
                subjectId: 'human-1',
                url: 'https://hooks.example.com/sub-1',
                events: ['publication.published'],
            }))!
            const sub2 = (await fixture.webhooks.create({
                projectId: fixture.projectA.project.id,
                subjectId: 'human-1',
                url: 'https://hooks.example.com/sub-2',
                events: ['publication.published'],
            }))!

            // Insert 1 delivery for sub2 to confirm pruning is strictly per subscription.
            await fixture.webhooks.recordDelivery({
                projectId: fixture.projectA.project.id,
                subscriptionId: sub2.subscription.id,
                eventId: 'evt_sub2',
                eventSequence: 1,
                eventType: 'publication.published',
                attemptNumber: 1,
                status: 'delivered',
                responseStatus: 204,
                durationMs: 12,
                responseExcerpt: 'sub2-ok',
                createdAt: baseTime + 1,
            })

            // Insert 105 deliveries for sub1 with an oversized multi-byte excerpt on the last one.
            const oversizedExcerpt = 'é'.repeat(800) // 1600 UTF-8 bytes
            for (let index = 1; index <= WEBHOOK_DELIVERY_HISTORY_LIMIT + 5; index += 1) {
                await fixture.webhooks.recordDelivery({
                    projectId: fixture.projectA.project.id,
                    subscriptionId: sub1.subscription.id,
                    eventId: `evt_${index}`,
                    eventSequence: index,
                    eventType: 'publication.published',
                    attemptNumber: 1,
                    status: index % 2 === 0 ? 'delivered' : 'retrying',
                    responseStatus: index % 2 === 0 ? 200 : 503,
                    durationMs: index * 10,
                    responseExcerpt:
                        index === WEBHOOK_DELIVERY_HISTORY_LIMIT + 5
                            ? oversizedExcerpt
                            : `resp-${index}`,
                    nextAttemptAt: index % 2 === 0 ? null : baseTime + index * 100 + 60_000,
                    createdAt: baseTime + index * 100,
                })
            }

            const sub1Deliveries = await fixture.webhooks.listDeliveries({
                projectId: fixture.projectA.project.id,
                subscriptionId: sub1.subscription.id,
                subjectId: 'human-1',
                limit: WEBHOOK_DELIVERY_HISTORY_LIMIT,
            })
            expect(sub1Deliveries).toHaveLength(WEBHOOK_DELIVERY_HISTORY_LIMIT)
            expect(sub1Deliveries![0]!.eventId).toBe('evt_105')
            expect(sub1Deliveries!.at(-1)!.eventId).toBe('evt_6')

            const excerptBytes = new TextEncoder().encode(sub1Deliveries![0]!.responseExcerpt!)
            expect(excerptBytes.byteLength).toBeLessThanOrEqual(WEBHOOK_RESPONSE_EXCERPT_MAX_BYTES)
            expect(excerptBytes.byteLength).toBe(1024)

            const sub2Deliveries = await fixture.webhooks.listDeliveries({
                projectId: fixture.projectA.project.id,
                subscriptionId: sub2.subscription.id,
                subjectId: 'human-1',
            })
            expect(sub2Deliveries).toHaveLength(1)
            expect(sub2Deliveries![0]!.eventId).toBe('evt_sub2')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})
