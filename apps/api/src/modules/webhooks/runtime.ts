import { mapJournalEventToWebhookEvent, type WebhookPublicEvent } from '@postdot/core'
import type { PrivateDestinationRule } from '@postdot/custom-http'
import {
    createInstallationProblemsStore,
    createWebhookStore,
    truncateWebhookResponseExcerpt,
    WEBHOOK_DELIVERY_LEASE_MS,
    WEBHOOK_MAX_RETRY_WINDOW_MS,
    WEBHOOK_PAUSED_AFTER_RETRIES_REASON,
    WEBHOOK_RETRY_BACKOFF_MS,
    type DatabaseHandle,
    type InstallationProblemsStore,
    type WebhookDelivery,
    type WebhookSecretCipher,
    type WebhookSubscription,
} from '@postdot/db'

import { withWorkSpan } from '../../telemetry-instrumentation'
import { createWebhookHttpSender } from './sender'

const defaultJournalBatchLimit = 100
const maxTimerDelayMs = 2_147_483_647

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
    readonly paused: boolean
    readonly nextRetryAt: number | null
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
    readonly leaseDurationMs?: number
    readonly problems?: InstallationProblemsStore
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

export function computeWebhookRetryDelayMs(attemptNumber: number): number {
    const index = Math.min(Math.max(0, attemptNumber - 1), WEBHOOK_RETRY_BACKOFF_MS.length - 1)
    return WEBHOOK_RETRY_BACKOFF_MS[index]!
}

function selectActiveRetryCycle(
    deliveries: readonly WebhookDelivery[]
): readonly WebhookDelivery[] {
    // Manual attempts (tests and redeliveries) never start, extend or end a retry cycle.
    const automatic = deliveries.filter(delivery => !delivery.manual)
    let lastFailedIndex = -1
    for (let index = 0; index < automatic.length; index += 1) {
        if (automatic[index]!.status === 'failed') {
            lastFailedIndex = index
        }
    }
    return lastFailedIndex >= 0 ? automatic.slice(lastFailedIndex + 1) : automatic
}

export function createWebhookDeliveryRuntime(
    options: WebhookDeliveryRuntimeOptions
): WebhookDeliveryRuntime {
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())
    const batchLimit = options.batchLimit ?? defaultJournalBatchLimit
    const leaseDurationMs = options.leaseDurationMs ?? WEBHOOK_DELIVERY_LEASE_MS
    const reportError = options.onError ?? (error => console.error('[postdot-webhooks]', error))
    const problems = options.problems ?? createInstallationProblemsStore(options.database, { now })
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
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let retryTimerDueAt: number | null = null
    const pendingProjectIds = new Set<string>()

    function clearRetryTimer(): void {
        if (retryTimer !== null) {
            clearTimeout(retryTimer)
            retryTimer = null
        }
        retryTimerDueAt = null
    }

    function scheduleRetryTimer(nextRetryAt: number | null): void {
        if (!started || nextRetryAt === null) {
            if (!started) clearRetryTimer()
            return
        }
        if (retryTimer !== null && retryTimerDueAt !== null && retryTimerDueAt <= nextRetryAt) {
            return
        }
        clearRetryTimer()
        const delayMs = Math.min(maxTimerDelayMs, Math.max(0, nextRetryAt - now()))
        retryTimerDueAt = nextRetryAt
        retryTimer = setTimeout(() => {
            retryTimer = null
            retryTimerDueAt = null
            if (!started) return
            void store.listProjectIdsWithActiveSubscriptions().then(enqueue).catch(reportError)
        }, delayMs)
    }

    async function refreshRetryTimer(): Promise<void> {
        if (!started) return
        try {
            const nextRetryAt = await store.getNextRetryAt()
            if (nextRetryAt === null) {
                clearRetryTimer()
            } else {
                scheduleRetryTimer(nextRetryAt)
            }
        } catch (error) {
            reportError(error)
        }
    }

    async function dispatchSingleSubscription(
        initialSubscription: WebhookSubscription
    ): Promise<WebhookSubscriptionDispatchResult> {
        let cursorSequence = initialSubscription.cursorSequence
        let scanned = 0
        let delivered = 0
        let failed = 0
        let paused = false
        let nextRetryAt: number | null = null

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
            let blocked = false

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
                        blocked = true
                        break
                    }
                    cursorSequence = row.sequence
                    continue
                }

                const existingDeliveries = await store.listDeliveriesForEvent(
                    current.projectId,
                    current.id,
                    mapped.id
                )
                const alreadyDelivered = existingDeliveries.some(
                    delivery => delivery.status === 'delivered'
                )
                if (alreadyDelivered) {
                    const advanced = await store.advanceCursor({
                        projectId: current.projectId,
                        subscriptionId: current.id,
                        expectedCursorSequence: cursorSequence,
                        nextCursorSequence: row.sequence,
                    })
                    if (!advanced) {
                        blocked = true
                        break
                    }
                    cursorSequence = row.sequence
                    continue
                }

                const currentTime = now()
                const activeCycle = selectActiveRetryCycle(existingDeliveries)
                const latestCycleAttempt = activeCycle.at(-1) ?? null
                if (
                    latestCycleAttempt !== null &&
                    (latestCycleAttempt.status === 'retrying' ||
                        latestCycleAttempt.status === 'pending') &&
                    latestCycleAttempt.nextAttemptAt !== null &&
                    latestCycleAttempt.nextAttemptAt > currentTime
                ) {
                    nextRetryAt = latestCycleAttempt.nextAttemptAt
                    blocked = true
                    break
                }

                const secrets = await store.resolveSigningSecrets(
                    current.projectId,
                    current.id,
                    currentTime
                )
                if (secrets === null) {
                    blocked = true
                    break
                }

                const attemptTimestamp = now()
                const previousAttemptNumber = existingDeliveries.reduce(
                    (max, item) => Math.max(max, item.attemptNumber),
                    0
                )
                const attemptNumber = previousAttemptNumber + 1
                const cycleAttemptCount = activeCycle.length + 1
                const cycleFirstAttemptAt = activeCycle[0]?.createdAt ?? attemptTimestamp

                const deliveryId = createId()
                const claim = await store.claimDeliveryAttempt({
                    projectId: current.projectId,
                    subscriptionId: current.id,
                    eventId: mapped.id,
                    eventSequence: row.sequence,
                    eventType: mapped.type,
                    attemptNumber,
                    deliveryId,
                    createdAt: attemptTimestamp,
                    leaseDurationMs,
                })
                if (claim.kind === 'leased') {
                    nextRetryAt = claim.leaseExpiresAt
                    blocked = true
                    break
                }
                if (claim.kind === 'skipped') {
                    blocked = true
                    break
                }

                const outcome = await withWorkSpan(
                    'postdot.webhook.deliver',
                    { 'postdot.webhook.event': mapped.type },
                    () =>
                        invokeWebhookSender(sender, {
                            subscription: current,
                            deliveryId: claim.delivery.id,
                            event: mapped,
                            secret: secrets.current,
                            timestampMs: attemptTimestamp,
                        })
                )

                const redactedExcerpt = redactSecretsFromExcerpt(
                    outcome.responseExcerpt,
                    secrets.current,
                    secrets.previous
                )
                const completedAt = Math.max(now(), attemptTimestamp)

                if (outcome.ok) {
                    const completed = await store.completeDeliveryAttempt({
                        projectId: current.projectId,
                        subscriptionId: current.id,
                        deliveryId: claim.delivery.id,
                        expectedCursorSequence: cursorSequence,
                        eventSequence: row.sequence,
                        status: 'delivered',
                        responseStatus: outcome.responseStatus,
                        durationMs: outcome.durationMs,
                        responseExcerpt: redactedExcerpt,
                        nextAttemptAt: null,
                        completedAt,
                    })
                    if (completed === null) {
                        blocked = true
                        break
                    }
                    cursorSequence = row.sequence
                    delivered += 1
                } else {
                    const backoffMs = computeWebhookRetryDelayMs(cycleAttemptCount)
                    const candidateNextAttemptAt = attemptTimestamp + backoffMs
                    const retryWindowExceeded =
                        attemptTimestamp - cycleFirstAttemptAt >= WEBHOOK_MAX_RETRY_WINDOW_MS ||
                        candidateNextAttemptAt - cycleFirstAttemptAt > WEBHOOK_MAX_RETRY_WINDOW_MS

                    if (retryWindowExceeded) {
                        const completed = await store.completeDeliveryAttempt({
                            projectId: current.projectId,
                            subscriptionId: current.id,
                            deliveryId: claim.delivery.id,
                            expectedCursorSequence: cursorSequence,
                            eventSequence: row.sequence,
                            status: 'failed',
                            responseStatus: outcome.responseStatus,
                            durationMs: outcome.durationMs,
                            responseExcerpt: redactedExcerpt,
                            nextAttemptAt: null,
                            completedAt,
                            pauseReason: WEBHOOK_PAUSED_AFTER_RETRIES_REASON,
                        })
                        paused = true
                        if (completed !== null) {
                            try {
                                await problems.record({
                                    occurredAt: completedAt,
                                    source: 'webhook',
                                    code: 'webhook_paused',
                                    message:
                                        'A webhook was paused after 3 days of failed deliveries.',
                                    projectId: current.projectId,
                                    subjectType: 'webhook',
                                    subjectId: current.id,
                                })
                            } catch {
                                // Recording a diagnostic problem must never break webhook dispatch.
                            }
                        }
                    } else {
                        await store.completeDeliveryAttempt({
                            projectId: current.projectId,
                            subscriptionId: current.id,
                            deliveryId: claim.delivery.id,
                            expectedCursorSequence: cursorSequence,
                            eventSequence: row.sequence,
                            status: 'retrying',
                            responseStatus: outcome.responseStatus,
                            durationMs: outcome.durationMs,
                            responseExcerpt: redactedExcerpt,
                            nextAttemptAt: candidateNextAttemptAt,
                            completedAt,
                        })
                        nextRetryAt = candidateNextAttemptAt
                    }
                    failed += 1
                    blocked = true
                    break
                }
            }

            if (blocked || rows.length < batchLimit) {
                break
            }
        }

        if (nextRetryAt !== null) {
            scheduleRetryTimer(nextRetryAt)
        }

        return {
            subscriptionId: initialSubscription.id,
            scanned,
            delivered,
            failed,
            paused,
            nextRetryAt,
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
        await refreshRetryTimer()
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
            void store.listProjectIdsWithActiveSubscriptions().then(enqueue).catch(reportError)
            void refreshRetryTimer()
        },

        async stop() {
            started = false
            clearRetryTimer()
            pendingProjectIds.clear()
            await activeTask
        },

        enqueue,
        dispatchProject,
        dispatchSubscription,
        dispatchAll,
    }
}

export async function invokeWebhookSender(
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
