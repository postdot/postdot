import {
    mapJournalEventToWebhookEvent,
    type WebhookPublicEvent,
} from '@postdot/core'
import type { PrivateDestinationRule } from '@postdot/custom-http'
import {
    createWebhookStore,
    truncateWebhookResponseExcerpt,
    type DatabaseHandle,
    type WebhookSecretCipher,
    type WebhookSubscription,
} from '@postdot/db'

import { createWebhookHttpSender } from './sender'

const defaultJournalBatchLimit = 100

export interface WebhookSendInput {
    readonly subscription: WebhookSubscription
    readonly deliveryId: string
    readonly event: WebhookPublicEvent
    readonly secret: string
    readonly timestampMs: number
}

export interface WebhookSendOutcome {
    readonly ok: boolean
    readonly responseStatus: number | null
    readonly durationMs: number
    readonly responseExcerpt: string | null
}

export type WebhookEventSender = (input: WebhookSendInput) => Promise<WebhookSendOutcome>

export interface WebhookSubscriptionDispatchResult {
    readonly subscriptionId: string
    readonly scanned: number
    readonly delivered: number
    readonly failed: number
    readonly cursorSequence: number
}

export interface WebhookProjectDispatchResult {
    readonly projectId: string
    readonly subscriptions: readonly WebhookSubscriptionDispatchResult[]
}

export interface WebhookDeliveryRuntimeOptions {
    readonly database: DatabaseHandle
    readonly cipher: WebhookSecretCipher
    readonly sender?: WebhookEventSender
    readonly privateDestinations?: readonly PrivateDestinationRule[]
    readonly studioOrigin?: string | null
    readonly now?: () => number
    readonly createId?: () => string
    readonly batchLimit?: number
    readonly onError?: (error: unknown) => void
}

export interface WebhookDeliveryRuntime {
    start(): void
    stop(): Promise<void>
    enqueue(projectIds: readonly string[]): void
    dispatchProject(projectId: string): Promise<WebhookProjectDispatchResult>
    dispatchSubscription(
        projectId: string,
        subscriptionId: string
    ): Promise<WebhookSubscriptionDispatchResult | null>
    dispatchAll(): Promise<readonly WebhookProjectDispatchResult[]>
}

export function createWebhookDeliveryRuntime(
    options: WebhookDeliveryRuntimeOptions
): WebhookDeliveryRuntime {
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())
    const batchLimit = options.batchLimit ?? defaultJournalBatchLimit
    const reportError =
        options.onError ?? (error => console.error('[postdot-webhooks]', error))
    const store = createWebhookStore(options.database, {
        cipher: options.cipher,
        now,
        createId,
    })

    const sender: WebhookEventSender =
        options.sender ??
        createWebhookHttpSender({
            privateDestinations: options.privateDestinations,
            now,
        })

    let started = false
    let activeTask: Promise<void> | null = null
    const pendingProjectIds = new Set<string>()

    async function dispatchSingleSubscription(
        initialSubscription: WebhookSubscription
    ): Promise<WebhookSubscriptionDispatchResult> {
        let cursorSequence = initialSubscription.cursorSequence
        let scanned = 0
        let delivered = 0
        let failed = 0

        while (true) {
            const current = await store.getById(
                initialSubscription.projectId,
                initialSubscription.id
            )
            if (current === null || current.state !== 'active') {
                break
            }
            cursorSequence = current.cursorSequence

            const rows = await store.readJournalEventsAfter(
                current.projectId,
                cursorSequence,
                batchLimit
            )
            if (rows.length === 0) {
                break
            }

            const subscribedEvents = new Set<string>(current.events)
            let blockedOnFailure = false

            for (const row of rows) {
                scanned += 1
                const mapped = mapJournalEventToWebhookEvent(row, {
                    studioOrigin: options.studioOrigin,
                })
                if (mapped === null || !subscribedEvents.has(mapped.type)) {
                    const advanced = await store.advanceCursor({
                        projectId: current.projectId,
                        subscriptionId: current.id,
                        expectedCursorSequence: cursorSequence,
                        nextCursorSequence: row.sequence,
                    })
                    if (!advanced) {
                        blockedOnFailure = true
                        break
                    }
                    cursorSequence = row.sequence
                    continue
                }

                const secrets = await store.resolveSigningSecrets(
                    current.projectId,
                    current.id,
                    now()
                )
                if (secrets === null) {
                    blockedOnFailure = true
                    break
                }

                const attemptTimestamp = now()
                const deliveryId = createId()
                const outcome = await invokeSender(sender, {
                    subscription: current,
                    deliveryId,
                    event: mapped,
                    secret: secrets.current,
                    timestampMs: attemptTimestamp,
                })

                const redactedExcerpt = redactSecretsFromExcerpt(
                    outcome.responseExcerpt,
                    secrets.current,
                    secrets.previous
                )

                if (outcome.ok) {
                    await store.recordDelivery({
                        projectId: current.projectId,
                        subscriptionId: current.id,
                        eventId: mapped.id,
                        eventSequence: row.sequence,
                        eventType: mapped.type,
                        attemptNumber: 1,
                        status: 'delivered',
                        responseStatus: outcome.responseStatus,
                        durationMs: outcome.durationMs,
                        responseExcerpt: redactedExcerpt,
                        nextAttemptAt: null,
                        createdAt: attemptTimestamp,
                    })
                    const advanced = await store.advanceCursor({
                        projectId: current.projectId,
                        subscriptionId: current.id,
                        expectedCursorSequence: cursorSequence,
                        nextCursorSequence: row.sequence,
                    })
                    if (!advanced) {
                        blockedOnFailure = true
                        break
                    }
                    cursorSequence = row.sequence
                    delivered += 1
                } else {
                    await store.recordDelivery({
                        projectId: current.projectId,
                        subscriptionId: current.id,
                        eventId: mapped.id,
                        eventSequence: row.sequence,
                        eventType: mapped.type,
                        attemptNumber: 1,
                        status: 'retrying',
                        responseStatus: outcome.responseStatus,
                        durationMs: outcome.durationMs,
                        responseExcerpt: redactedExcerpt,
                        nextAttemptAt: attemptTimestamp + 60_000,
                        createdAt: attemptTimestamp,
                    })
                    failed += 1
                    blockedOnFailure = true
                    break
                }
            }

            if (blockedOnFailure || rows.length < batchLimit) {
                break
            }
        }

        return {
            subscriptionId: initialSubscription.id,
            scanned,
            delivered,
            failed,
            cursorSequence,
        }
    }

    async function dispatchProject(projectId: string): Promise<WebhookProjectDispatchResult> {
        const subscriptions = await store.listActiveSubscriptions(projectId)
        const results: WebhookSubscriptionDispatchResult[] = []
        for (const subscription of subscriptions) {
            results.push(await dispatchSingleSubscription(subscription))
        }
        return {
            projectId,
            subscriptions: results,
        }
    }

    async function dispatchSubscription(
        projectId: string,
        subscriptionId: string
    ): Promise<WebhookSubscriptionDispatchResult | null> {
        const subscription = await store.getById(projectId, subscriptionId)
        if (subscription === null || subscription.state !== 'active') {
            return null
        }
        return dispatchSingleSubscription(subscription)
    }

    async function dispatchAll(): Promise<readonly WebhookProjectDispatchResult[]> {
        const projectIds = await store.listProjectIdsWithActiveSubscriptions()
        const results: WebhookProjectDispatchResult[] = []
        for (const projectId of projectIds) {
            results.push(await dispatchProject(projectId))
        }
        return results
    }

    async function drainPendingProjects(): Promise<void> {
        while (started && pendingProjectIds.size > 0) {
            const batch = [...pendingProjectIds]
            pendingProjectIds.clear()
            for (const projectId of batch) {
                if (!started) return
                try {
                    await dispatchProject(projectId)
                } catch (error) {
                    reportError(error)
                }
            }
        }
    }

    function scheduleDrain(): void {
        if (!started || activeTask !== null || pendingProjectIds.size === 0) return
        activeTask = drainPendingProjects().finally(() => {
            activeTask = null
            if (started && pendingProjectIds.size > 0) {
                scheduleDrain()
            }
        })
    }

    function enqueue(projectIds: readonly string[]): void {
        for (const projectId of projectIds) {
            const normalized = projectId.trim()
            if (normalized.length > 0) {
                pendingProjectIds.add(normalized)
            }
        }
        scheduleDrain()
    }

    return {
        start() {
            if (started) return
            started = true
            void store
                .listProjectIdsWithActiveSubscriptions()
                .then(enqueue)
                .catch(reportError)
        },

        async stop() {
            started = false
            pendingProjectIds.clear()
            await activeTask
        },

        enqueue,
        dispatchProject,
        dispatchSubscription,
        dispatchAll,
    }
}

async function invokeSender(
    sender: WebhookEventSender,
    input: WebhookSendInput
): Promise<WebhookSendOutcome> {
    const startedAt = Date.now()
    try {
        const outcome = await sender(input)
        const is2xx =
            outcome.responseStatus !== null &&
            outcome.responseStatus >= 200 &&
            outcome.responseStatus <= 299
        return {
            ok: outcome.ok && is2xx,
            responseStatus: outcome.responseStatus,
            durationMs: Math.max(0, Math.round(outcome.durationMs)),
            responseExcerpt: truncateWebhookResponseExcerpt(outcome.responseExcerpt),
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Webhook request failed'
        return {
            ok: false,
            responseStatus: null,
            durationMs: Math.max(0, Date.now() - startedAt),
            responseExcerpt: truncateWebhookResponseExcerpt(message),
        }
    }
}

export function redactSecretsFromExcerpt(
    excerpt: string | null | undefined,
    currentSecret: string,
    previousSecret?: string | null
): string | null {
    if (excerpt === null || excerpt === undefined) return null
    let sanitized = excerpt
    if (currentSecret.length > 0) {
        sanitized = sanitized.replaceAll(currentSecret, '[REDACTED]')
    }
    if (previousSecret !== null && previousSecret !== undefined && previousSecret.length > 0) {
        sanitized = sanitized.replaceAll(previousSecret, '[REDACTED]')
    }
    return truncateWebhookResponseExcerpt(sanitized)
}
