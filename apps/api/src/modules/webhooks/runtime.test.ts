import { describe, expect, it } from 'bun:test'
import { createHmac, timingSafeEqual } from 'node:crypto'

import { createWebhookTestEvent, mapJournalEventToWebhookEvent } from '@postdot/core'
import type { CustomHttpRequest, CustomHttpRequester } from '@postdot/custom-http'
import {
    createAccessStore,
    createEventJournalStore,
    createInstallationProblemsStore,
    createManualStore,
    createNotificationStore,
    createWebhookStore,
    createWorkflowStore,
    setDatabaseCommitObserver,
    WEBHOOK_DELIVERY_LEASE_MS,
    WEBHOOK_MAX_RETRY_WINDOW_MS,
    WEBHOOK_PAUSED_AFTER_RETRIES_REASON,
    WEBHOOK_PAUSED_NOTIFICATION_TITLE,
    WEBHOOK_RETRY_BACKOFF_MS,
} from '@postdot/db'
import { closeTestDatabase, insertRow, openTestDatabase } from '@postdot/db/testing'

import { createPublisherRuntime } from '../publishers/runtime'
import { createWebhookDeliveryRuntime, type WebhookSendInput } from './runtime'
import { createWebhookHttpSender, verifyWebhookSignature } from './sender'

const encryptionKey = new Uint8Array(32).fill(9)

/**
 * Verbatim Node verification snippet from apps/docs/content/docs/(developers)/(clients)/webhooks.mdx.
 */
function verifyPostdotFromGuide(rawBody: string, headers: Headers, secret: string): boolean {
    const timestamp = headers.get('x-postdot-timestamp') ?? ''
    const signature = headers.get('x-postdot-signature') ?? ''
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false
    const expected =
        'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')
    const a = Buffer.from(signature)
    const b = Buffer.from(expected)
    return a.length === b.length && timingSafeEqual(a, b)
}

async function seedProjectWithMembers(initialTime = 1_800_000_000_000) {
    let currentTime = initialTime
    const now = () => currentTime
    const { database } = await openTestDatabase()
    const publisher = createPublisherRuntime(database, {
        apiOrigin: 'http://localhost:3000',
        webOrigin: 'https://studio.postdot.example',
        publisherEncryptionKey: encryptionKey,
        publisherEncryptionKeyId: 'test-v1',
        now,
    })
    const access = createAccessStore(database, { now })
    const manualStore = createManualStore(database, { now })
    const webhooks = createWebhookStore(database, {
        cipher: publisher.webhookSecretCipher,
        now,
    })
    const journal = createEventJournalStore(database)
    const notifications = createNotificationStore(database, { now })

    const ownerUserId = 'user-owner'
    const editorUserId = 'user-editor'
    await insertRow(database, 'user', [
        {
            id: ownerUserId,
            name: 'Project Owner',
            email: 'owner@postdot.test',
            emailVerified: 1,
            createdAt: currentTime,
            updatedAt: currentTime,
        },
        {
            id: editorUserId,
            name: 'Project Editor',
            email: 'editor@postdot.test',
            emailVerified: 1,
            createdAt: currentTime,
            updatedAt: currentTime,
        },
    ])

    await access.claimFirstAccount({ userId: ownerUserId })
    const workspace = await access.getDefaultWorkspace()
    if (workspace === null) {
        throw new Error('Expected default workspace')
    }
    await database.sql
        .statement(
            `insert into instance_memberships
             (id, user_id, role, state, created_at, updated_at)
             values ('instance-membership:editor', ?1, 'member', 'enabled', ?2, ?2)`
        )
        .run(editorUserId, currentTime)
    await database.sql
        .statement(
            `insert into member
             (id, organization_id, user_id, role, created_at)
             values ('workspace-member:editor', ?1, ?2, 'member', ?3)`
        )
        .run(workspace.organizationId, editorUserId, currentTime)

    const createdProject = await manualStore.createProject({
        name: 'Webhook Runtime Project',
        timeZone: 'UTC',
        subjectId: ownerUserId,
        displayName: 'Project Owner',
        workspaceId: workspace.id,
    })
    const projectId = createdProject.project.id
    await access.ensureProjectOwnerMembership({
        projectId,
        userId: ownerUserId,
    })
    await access.grantProjectUserAccess({
        projectId,
        userId: editorUserId,
        role: 'editor',
    })

    const ownerActorRow = await database.sql
        .statement<{ id: string }, [string, string]>(
            `select id from actors where project_id = ?1 and subject_id = ?2 and kind = 'human' limit 1`
        )
        .get(projectId, ownerUserId)
    if (ownerActorRow === null) {
        throw new Error('Expected owner human actor')
    }

    return {
        database,
        publisher,
        access,
        manualStore,
        webhooks,
        journal,
        notifications,
        projectId,
        ownerUserId,
        editorUserId,
        ownerActorId: ownerActorRow.id,
        now,
        setTime(ms: number) {
            currentTime = ms
        },
        advanceTime(ms: number) {
            currentTime += ms
        },
    }
}

describe('webhook delivery runtime', () => {
    it('delivers subscribed events in strict sequence order and advances cursor across unmapped and unsubscribed rows', async () => {
        const fixture = await seedProjectWithMembers()
        try {
            const {
                database,
                publisher,
                webhooks,
                journal,
                projectId,
                ownerUserId,
                ownerActorId,
                now,
            } = fixture
            const created = await webhooks.create({
                projectId,
                subjectId: ownerUserId,
                url: 'https://hooks.example.test/order',
                events: ['post.created', 'publication.published'],
            })
            expect(created).not.toBeNull()
            const subscriptionId = created!.subscription.id

            // Append: unmapped row -> subscribed row -> unsubscribed mapped row -> subscribed row -> unmapped row
            await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'channel.created',
                version: 1,
                subject: { type: 'channel', id: 'ch_1' },
                payload: { name: 'Blog' },
                occurredAt: now(),
            })
            const firstPost = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post_1' },
                payload: { publicationIds: ['pub_1'] },
                occurredAt: now() + 1000,
            })
            await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'post.source.updated',
                version: 1,
                subject: { type: 'post', id: 'post_1' },
                payload: { reason: 'edit' },
                occurredAt: now() + 2000,
            })
            const published = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'publication.execution.succeeded',
                version: 1,
                subject: { type: 'publication', id: 'pub_1' },
                payload: {
                    postId: 'post_1',
                    channelId: 'ch_1',
                    state: 'published',
                    deliveryMode: 'automatic',
                    externalUrl: 'https://example.com/posts/1',
                },
                occurredAt: now() + 3000,
            })
            const trailingUnmapped = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'channel.updated',
                version: 1,
                subject: { type: 'channel', id: 'ch_1' },
                payload: { name: 'Blog v2' },
                occurredAt: now() + 4000,
            })

            const received: WebhookSendInput[] = []
            const runtime = createWebhookDeliveryRuntime({
                database,
                cipher: publisher.webhookSecretCipher,
                studioOrigin: 'https://studio.postdot.example',
                now,
                sender: async input => {
                    received.push(input)
                    return {
                        ok: true,
                        responseStatus: 204,
                        durationMs: 12,
                        responseExcerpt: null,
                    }
                },
            })

            const result = await runtime.dispatchProject(projectId)
            expect(result.subscriptions).toHaveLength(1)
            expect(result.subscriptions[0]?.delivered).toBe(2)
            expect(result.subscriptions[0]?.failed).toBe(0)
            expect(result.subscriptions[0]?.scanned).toBe(5)

            // Only the 2 subscribed events were sent, in exact journal order.
            expect(received.map(item => item.event.type)).toEqual([
                'post.created',
                'publication.published',
            ])
            expect(received[0]?.event.id).toBe(`evt_${firstPost.id}`)
            expect(received[1]?.event.id).toBe(`evt_${published.id}`)
            expect(received[1]?.event.links).toEqual({
                studio: `https://studio.postdot.example/dashboard/projects/${projectId}/publications/pub_1`,
                api: `/api/projects/${projectId}/publications/pub_1`,
            })

            // Cursor advanced past the trailing unmapped journal row too.
            const updatedSub = await webhooks.getById(projectId, subscriptionId)
            const expectedCursor = Number(trailingUnmapped.cursor.split(':')[1])
            expect(updatedSub?.cursorSequence).toBe(expectedCursor)

            // Only 2 delivery rows were recorded (none for unmapped or unsubscribed rows).
            const deliveries = await webhooks.listDeliveries({
                projectId,
                subscriptionId,
                subjectId: ownerUserId,
            })
            expect(deliveries).toHaveLength(2)
            expect(deliveries?.every(item => item.status === 'delivered')).toBe(true)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('follows the backoff retry schedule, holds later events behind a failure, and delivers them after recovery', async () => {
        const fixture = await seedProjectWithMembers()
        try {
            const {
                database,
                publisher,
                webhooks,
                journal,
                projectId,
                ownerUserId,
                ownerActorId,
                now,
                advanceTime,
            } = fixture
            const created = await webhooks.create({
                projectId,
                subjectId: ownerUserId,
                url: 'https://hooks.example.test/retry',
                events: ['post.created'],
            })
            const subscriptionId = created!.subscription.id

            const firstEvent = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post_first' },
                payload: {},
                occurredAt: now(),
            })
            const secondEvent = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post_second' },
                payload: {},
                occurredAt: now() + 1000,
            })

            let shouldFail = true
            const sentEventIds: string[] = []
            const runtime = createWebhookDeliveryRuntime({
                database,
                cipher: publisher.webhookSecretCipher,
                now,
                sender: async input => {
                    sentEventIds.push(input.event.id)
                    if (shouldFail) {
                        return {
                            ok: false,
                            responseStatus: 503,
                            durationMs: 25,
                            responseExcerpt: 'Service Unavailable',
                        }
                    }
                    return {
                        ok: true,
                        responseStatus: 200,
                        durationMs: 10,
                        responseExcerpt: 'ok',
                    }
                },
            })

            // Walk through the full backoff sequence: 1m, 5m, 30m, 2h, 6h, 12h, then 12h again.
            const expectedBackoffs = [
                ...WEBHOOK_RETRY_BACKOFF_MS,
                WEBHOOK_RETRY_BACKOFF_MS[WEBHOOK_RETRY_BACKOFF_MS.length - 1]!,
            ]
            for (const expectedDelay of expectedBackoffs) {
                const attemptAt = now()
                const step = await runtime.dispatchSubscription(projectId, subscriptionId)
                expect(step?.delivered).toBe(0)
                expect(step?.failed).toBe(1)
                expect(step?.paused).toBe(false)
                expect(step?.nextRetryAt).toBe(attemptAt + expectedDelay)

                // Dispatching 1ms early must hold the retry and not send anything.
                advanceTime(expectedDelay - 1)
                const countBeforeEarly = sentEventIds.length
                const early = await runtime.dispatchSubscription(projectId, subscriptionId)
                expect(early?.delivered).toBe(0)
                expect(early?.failed).toBe(0)
                expect(sentEventIds).toHaveLength(countBeforeEarly)

                advanceTime(1)
            }

            // Head-of-line blocking: every attempt so far was only for the first event.
            expect(sentEventIds.every(id => id === `evt_${firstEvent.id}`)).toBe(true)

            // Endpoint recovers: first event succeeds, and the held second event is delivered right after.
            shouldFail = false
            const recovered = await runtime.dispatchSubscription(projectId, subscriptionId)
            expect(recovered?.delivered).toBe(2)
            expect(recovered?.failed).toBe(0)
            expect(sentEventIds.slice(-2)).toEqual([
                `evt_${firstEvent.id}`,
                `evt_${secondEvent.id}`,
            ])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('pauses after 3 days of failures, notifies only project owners, and resumes from the failed event', async () => {
        const fixture = await seedProjectWithMembers()
        try {
            const {
                database,
                publisher,
                webhooks,
                journal,
                notifications,
                projectId,
                ownerUserId,
                editorUserId,
                ownerActorId,
                now,
                advanceTime,
                setTime,
            } = fixture

            const created = await webhooks.create({
                projectId,
                subjectId: ownerUserId,
                url: 'https://hooks.example.test/pause',
                events: ['post.created'],
            })
            const subscriptionId = created!.subscription.id
            const initialCursor = created!.subscription.cursorSequence

            const firstEvent = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post_fail' },
                payload: {},
                occurredAt: now(),
            })

            let shouldFail = true
            const sentEventIds: string[] = []
            const runtime = createWebhookDeliveryRuntime({
                database,
                cipher: publisher.webhookSecretCipher,
                now,
                sender: async input => {
                    sentEventIds.push(input.event.id)
                    if (shouldFail) {
                        return {
                            ok: false,
                            responseStatus: 500,
                            durationMs: 30,
                            responseExcerpt: 'internal error',
                        }
                    }
                    return {
                        ok: true,
                        responseStatus: 200,
                        durationMs: 15,
                        responseExcerpt: 'ok',
                    }
                },
            })

            // Drive retries until the 3-day window expires and the subscription auto-pauses.
            const startedAt = now()
            let pausedStep = null
            for (let iteration = 0; iteration < 20; iteration += 1) {
                const result = await runtime.dispatchSubscription(projectId, subscriptionId)
                if (result?.paused) {
                    pausedStep = result
                    break
                }
                expect(result?.nextRetryAt).not.toBeNull()
                setTime(result!.nextRetryAt!)
            }

            expect(pausedStep).not.toBeNull()
            expect(pausedStep?.paused).toBe(true)
            expect(now() - startedAt).toBeLessThanOrEqual(WEBHOOK_MAX_RETRY_WINDOW_MS)

            const problems = await createInstallationProblemsStore(database, { now }).list()
            expect(problems.items).toHaveLength(1)
            expect(problems.items[0]).toMatchObject({
                source: 'webhook',
                code: 'webhook_paused',
                message: 'A webhook was paused after 3 days of failed deliveries.',
                projectId,
                subjectType: 'webhook',
                subjectId: subscriptionId,
            })
            expect(now() - startedAt).toBeGreaterThan(2 * 24 * 60 * 60 * 1000)

            // Subscription is paused and cursor has NOT moved past the failed event.
            const pausedSub = await webhooks.getById(projectId, subscriptionId)
            expect(pausedSub?.state).toBe('paused')
            expect(pausedSub?.pausedReason).toBe(WEBHOOK_PAUSED_AFTER_RETRIES_REASON)
            expect(pausedSub?.cursorSequence).toBe(initialCursor)

            // Project owner received an in-app notification; project editor did not.
            const ownerInbox = await notifications.listForUser({
                userId: ownerUserId,
                projectId,
            })
            expect(ownerInbox.items).toHaveLength(1)
            expect(ownerInbox.items[0]?.kind).toBe('webhook_paused')
            expect(ownerInbox.items[0]?.title).toBe(WEBHOOK_PAUSED_NOTIFICATION_TITLE)
            expect(ownerInbox.items[0]?.body).toBe(
                'Webhook hooks.example.test was paused after 3 days of failed deliveries.'
            )
            expect(ownerInbox.items[0]?.subject).toEqual({
                type: 'webhook_subscription',
                id: subscriptionId,
            })
            const editorInbox = await notifications.listForUser({
                userId: editorUserId,
                projectId,
            })
            expect(editorInbox.items).toHaveLength(0)

            // Another event arrives while paused: nothing is sent.
            advanceTime(60_000)
            const whilePausedEvent = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post_during_pause' },
                payload: {},
                occurredAt: now(),
            })
            const attemptsWhilePaused = sentEventIds.length
            expect(await runtime.dispatchProject(projectId)).toEqual({
                projectId,
                subscriptions: [],
            })
            expect(sentEventIds).toHaveLength(attemptsWhilePaused)

            // Resuming fires the database commit observer so a running dispatcher wakes immediately.
            const committedProjects: string[] = []
            const stopObserving = setDatabaseCommitObserver(database, projectIds => {
                committedProjects.push(...projectIds)
            })
            try {
                const resumed = await webhooks.resume({
                    projectId,
                    subscriptionId,
                    subjectId: ownerUserId,
                })
                expect(resumed?.state).toBe('active')
                expect(resumed?.pausedReason).toBeNull()
                expect(resumed?.cursorSequence).toBe(initialCursor)
            } finally {
                stopObserving()
            }
            expect(committedProjects).toContain(projectId)

            // Endpoint is healthy again: resuming continues from the failed event, then delivers the queued event in order.
            shouldFail = false
            const afterResume = await runtime.dispatchProject(projectId)
            expect(afterResume.subscriptions).toHaveLength(1)
            expect(afterResume.subscriptions[0]?.delivered).toBe(2)
            expect(sentEventIds.slice(-2)).toEqual([
                `evt_${firstEvent.id}`,
                `evt_${whilePausedEvent.id}`,
            ])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('ignores failed manual redeliveries when computing the retry window and the pause', async () => {
        const fixture = await seedProjectWithMembers()
        try {
            const { database, publisher, webhooks, journal, projectId, ownerUserId, ownerActorId } =
                fixture
            const { now, advanceTime, setTime } = fixture
            const created = await webhooks.create({
                projectId,
                subjectId: ownerUserId,
                url: 'https://hooks.example.test/manual',
                events: ['post.created'],
            })
            const subscriptionId = created!.subscription.id
            const event = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post_manual' },
                payload: {},
                occurredAt: now(),
            })
            const runtime = createWebhookDeliveryRuntime({
                database,
                cipher: publisher.webhookSecretCipher,
                now,
                sender: async () => ({
                    ok: false,
                    responseStatus: 500,
                    durationMs: 10,
                    responseExcerpt: 'down',
                }),
            })

            const startedAt = now()
            const first = await runtime.dispatchSubscription(projectId, subscriptionId)
            expect(first?.nextRetryAt).not.toBeNull()

            // A person redelivers the failing event many times; each failure is recorded as manual.
            let paused = false
            for (let iteration = 0; iteration < 20 && !paused; iteration += 1) {
                advanceTime(60_000)
                const attempts = await webhooks.listDeliveriesForEvent(
                    projectId,
                    subscriptionId,
                    `evt_${event.id}`
                )
                await webhooks.recordDelivery({
                    projectId,
                    subscriptionId,
                    eventId: `evt_${event.id}`,
                    eventSequence: attempts[0]?.eventSequence ?? null,
                    eventType: 'post.created',
                    attemptNumber: Math.max(...attempts.map(item => item.attemptNumber)) + 1,
                    status: 'failed',
                    responseStatus: 500,
                    manual: true,
                })
                const next = (
                    await webhooks.listDeliveriesForEvent(
                        projectId,
                        subscriptionId,
                        `evt_${event.id}`
                    )
                )
                    .filter(item => !item.manual && item.nextAttemptAt !== null)
                    .at(-1)?.nextAttemptAt
                if (next !== undefined && next !== null && next > now()) setTime(next)
                const result = await runtime.dispatchSubscription(projectId, subscriptionId)
                paused = result?.paused === true
            }

            // The window still counts from the first automatic attempt.
            expect(paused).toBe(true)
            expect(now() - startedAt).toBeLessThanOrEqual(WEBHOOK_MAX_RETRY_WINDOW_MS)
            const attempts = await webhooks.listDeliveriesForEvent(
                projectId,
                subscriptionId,
                `evt_${event.id}`
            )
            expect(attempts.some(item => item.manual)).toBe(true)
            expect((await webhooks.getById(projectId, subscriptionId))?.state).toBe('paused')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('redelivers an event when a previous worker crashed mid-delivery after the lease expires', async () => {
        const fixture = await seedProjectWithMembers()
        try {
            const {
                database,
                publisher,
                webhooks,
                journal,
                projectId,
                ownerUserId,
                ownerActorId,
                now,
                advanceTime,
            } = fixture

            const created = await webhooks.create({
                projectId,
                subjectId: ownerUserId,
                url: 'https://hooks.example.test/crash',
                events: ['post.created'],
            })
            const subscriptionId = created!.subscription.id

            const postEvent = await journal.append({
                projectId,
                actorId: ownerActorId,
                name: 'post.created',
                version: 1,
                subject: { type: 'post', id: 'post_crash' },
                payload: {},
                occurredAt: now(),
            })
            const eventSequence = Number(postEvent.cursor.split(':')[1])
            const mapped = mapJournalEventToWebhookEvent({
                sequence: eventSequence,
                id: postEvent.id,
                projectId,
                action: postEvent.name,
                entityType: postEvent.subject.type,
                entityId: postEvent.subject.id,
                metadata: postEvent.payload,
                createdAt: postEvent.occurredAt,
            })
            expect(mapped).not.toBeNull()

            // Worker 1 claims the lease and crashes before calling completeDeliveryAttempt.
            const claimed = await webhooks.claimDeliveryAttempt({
                projectId,
                subscriptionId,
                eventId: mapped!.id,
                eventSequence,
                eventType: mapped!.type,
                attemptNumber: 1,
                createdAt: now(),
                leaseDurationMs: WEBHOOK_DELIVERY_LEASE_MS,
            })
            expect(claimed.kind).toBe('claimed')

            const received: WebhookSendInput[] = []
            const runtime = createWebhookDeliveryRuntime({
                database,
                cipher: publisher.webhookSecretCipher,
                now,
                sender: async input => {
                    received.push(input)
                    return {
                        ok: true,
                        responseStatus: 200,
                        durationMs: 8,
                        responseExcerpt: 'recovered',
                    }
                },
            })

            // Before lease expiry, another worker respects the active lease and does not send.
            advanceTime(WEBHOOK_DELIVERY_LEASE_MS - 1_000)
            const whileLeased = await runtime.dispatchSubscription(projectId, subscriptionId)
            expect(whileLeased?.delivered).toBe(0)
            expect(whileLeased?.nextRetryAt).not.toBeNull()
            expect(received).toHaveLength(0)

            // Once the lease expires, the dispatcher expires the stale pending row and redelivers.
            advanceTime(1_000)
            const recovered = await runtime.dispatchSubscription(projectId, subscriptionId)
            expect(recovered?.delivered).toBe(1)
            expect(recovered?.cursorSequence).toBe(eventSequence)
            expect(received).toHaveLength(1)
            expect(received[0]?.event.id).toBe(mapped!.id)

            const attempts = await webhooks.listDeliveriesForEvent(
                projectId,
                subscriptionId,
                mapped!.id
            )
            expect(attempts).toHaveLength(2)
            expect(attempts[0]?.attemptNumber).toBe(1)
            expect(attempts[0]?.status).toBe('retrying')
            expect(attempts[1]?.attemptNumber).toBe(2)
            expect(attempts[1]?.status).toBe('delivered')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('delivers publication.due journal rows created by the workflow store sweep', async () => {
        const fixture = await seedProjectWithMembers()
        try {
            const { database, publisher, manualStore, webhooks, projectId, ownerUserId, now } =
                fixture
            const workflowStore = createWorkflowStore(database)

            const channel = await manualStore.createChannel({
                projectId,
                subjectId: ownerUserId,
                name: 'Manual Channel',
            })
            expect(channel).not.toBeNull()

            const dueAt = now()
            const createdPost = await manualStore.createPost({
                projectId,
                subjectId: ownerUserId,
                title: 'Manual post',
                sourceContent: {
                    body: { text: 'Hello manual desk', format: 'plain_text' },
                    media: [],
                },
                publications: [
                    {
                        channelId: channel!.id,
                        deliveryMode: 'manual',
                        scheduledAt: dueAt,
                        targetContent: {
                            body: 'Hello manual desk',
                            media: [],
                        },
                    },
                ],
            })
            expect(createdPost).not.toBeNull()
            const publication = createdPost!.publications[0]!

            const created = await webhooks.create({
                projectId,
                subjectId: ownerUserId,
                url: 'https://hooks.example.test/due',
                events: ['publication.due'],
            })
            expect(created).not.toBeNull()

            // Repeated sweeps emit only one publication.due row.
            expect(await workflowStore.recordDueManualPublications({ projectId, now: dueAt })).toBe(
                1
            )
            expect(
                await workflowStore.recordDueManualPublications({
                    projectId,
                    now: dueAt + 5_000,
                })
            ).toBe(0)

            const sent: WebhookSendInput[] = []
            const runtime = createWebhookDeliveryRuntime({
                database,
                cipher: publisher.webhookSecretCipher,
                studioOrigin: 'https://studio.postdot.example',
                now,
                sender: async input => {
                    sent.push(input)
                    return { ok: true, responseStatus: 200, durationMs: 5, responseExcerpt: null }
                },
            })

            const dispatched = await runtime.dispatchProject(projectId)
            expect(dispatched.subscriptions[0]?.delivered).toBe(1)
            expect(sent).toHaveLength(1)
            expect(sent[0]?.event.type).toBe('publication.due')
            expect(sent[0]?.event.data).toEqual({
                postId: createdPost!.post.id,
                publicationId: publication.id,
                channelId: channel!.id,
                state: 'ready',
                scheduledAt: new Date(dueAt).toISOString(),
                deliveryMode: 'manual',
                externalUrl: null,
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})

describe('webhook HTTP sender and guide signature verification', () => {
    it('signs outbound requests so the Node snippet from webhooks.mdx verifies them and redacts secrets from excerpts', async () => {
        const nowMs = Date.now()
        const secret = 'whsec_test_signing_secret_0123456789abcdef'
        const oldSecret = 'whsec_previous_signing_secret_fedcba987654'

        let capturedRequest: CustomHttpRequest | null = null
        let capturedRawBody = ''
        const requester: CustomHttpRequester = {
            async request(request) {
                capturedRequest = request
                const chunks: Buffer[] = []
                if (request.body) {
                    await request.body.write(async chunk => {
                        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
                    })
                }
                capturedRawBody = Buffer.concat(chunks).toString('utf8')
                return {
                    status: 200,
                    headers: { 'content-type': 'text/plain' },
                    body: `accepted with echoed ${secret}`,
                    bodyTruncated: false,
                }
            },
        }

        const sender = createWebhookHttpSender({
            resolveHostname: async () => [{ address: '93.184.216.34', family: 4 }],
            requester,
            now: () => nowMs,
        })

        const event = createWebhookTestEvent({
            id: 'test-sig-1',
            projectId: 'proj_1',
            webhookId: 'wh_1',
            createdAt: nowMs,
            studioOrigin: 'https://studio.postdot.example',
        })

        const outcome = await sender({
            subscription: {
                id: 'wh_1',
                projectId: 'proj_1',
                url: 'https://receiver.example.test/postdot',
                events: ['publication.due'],
                state: 'active',
                pausedReason: null,
                cursorSequence: 0,
                secretVersion: 2,
                previousSecretExpiresAt: nowMs + 24 * 60 * 60 * 1000,
                createdByActorId: 'actor_1',
                updatedByActorId: 'actor_1',
                createdAt: nowMs - 10_000,
                updatedAt: nowMs,
            },
            deliveryId: 'del_sig_1',
            event,
            secret,
            timestampMs: nowMs,
        })

        expect(outcome.ok).toBe(true)
        expect(outcome.responseStatus).toBe(200)
        // Secret echoed by remote server is redacted from stored response excerpt.
        expect(outcome.responseExcerpt).not.toContain(secret)
        expect(outcome.responseExcerpt).toContain('[REDACTED]')

        expect(capturedRequest).not.toBeNull()
        const headers = new Headers(capturedRequest!.headers)
        expect(headers.get('content-type')).toBe('application/json')
        expect(headers.get('x-postdot-event')).toBe('webhook.test')
        expect(headers.get('x-postdot-delivery-id')).toBe('del_sig_1')
        expect(headers.get('x-postdot-webhook-version')).toBe('1')

        // Exact Node verification snippet from webhooks.mdx passes on the sent request.
        expect(verifyPostdotFromGuide(capturedRawBody, headers, secret)).toBe(true)

        // Fails on wrong secret, tampered body, or stale timestamp (> 300s).
        expect(verifyPostdotFromGuide(capturedRawBody, headers, oldSecret)).toBe(false)
        expect(verifyPostdotFromGuide(`${capturedRawBody} `, headers, secret)).toBe(false)

        const staleHeaders = new Headers(headers)
        staleHeaders.set('x-postdot-timestamp', String(Math.floor(nowMs / 1000) - 600))
        expect(verifyPostdotFromGuide(capturedRawBody, staleHeaders, secret)).toBe(false)

        // Rotation window helper verifies with [current, previous].
        expect(
            verifyWebhookSignature({
                rawBody: capturedRawBody,
                timestampHeader: headers.get('x-postdot-timestamp'),
                signatureHeader: headers.get('x-postdot-signature'),
                secrets: [oldSecret, secret],
                nowMs,
            })
        ).toBe(true)
    })
})
