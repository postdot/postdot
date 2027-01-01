import { randomBytes } from 'node:crypto'

import {
    createUserNotification,
    DomainInvariantError,
    isWebhookEventType,
    requireNonBlank,
    requireTimestamp,
    WEBHOOK_PAUSED_NOTIFICATION_TITLE,
    webhookPausedNotificationBody,
    type WebhookEventJournalRow,
    type WebhookEventType,
} from '@postdot/core'

import { createAccessStore } from './access-store'
import { recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import type { WebhookSecretCipher } from './webhook-secret-crypto'

export const WEBHOOK_DELIVERY_HISTORY_LIMIT = 100
export const WEBHOOK_RESPONSE_EXCERPT_MAX_BYTES = 1024
export const WEBHOOK_SECRET_ROTATION_WINDOW_MS = 24 * 60 * 60 * 1000
export const WEBHOOK_URL_MAX_LENGTH = 2048
export const WEBHOOK_PAUSED_REASON_MAX_LENGTH = 500
export const WEBHOOK_MAX_RETRY_WINDOW_MS = 3 * 24 * 60 * 60 * 1000
export const WEBHOOK_RETRY_BACKOFF_MS = [
    60_000,
    5 * 60_000,
    30 * 60_000,
    2 * 60 * 60_000,
    6 * 60 * 60_000,
    12 * 60 * 60_000,
] as const
export const WEBHOOK_PAUSED_AFTER_RETRIES_REASON = 'Delivery failed after 3 days of retries'
export { WEBHOOK_PAUSED_NOTIFICATION_TITLE }
export const WEBHOOK_DELIVERY_LEASE_MS = 30_000

export type WebhookSubscriptionState = 'active' | 'paused'
export type WebhookDeliveryStatus = 'pending' | 'retrying' | 'delivered' | 'failed'

const validDeliveryStatuses = new Set<WebhookDeliveryStatus>([
    'pending',
    'retrying',
    'delivered',
    'failed',
])

interface HumanActorRow {
    readonly id: string
}

interface SubscriptionRow {
    readonly id: string
    readonly projectId: string
    readonly url: string
    readonly eventsJson: string
    readonly secretVersion: number
    readonly previousSecretExpiresAt: number | null
    readonly state: WebhookSubscriptionState
    readonly pausedReason: string | null
    readonly cursorSequence: number
    readonly createdByActorId: string
    readonly updatedByActorId: string
    readonly createdAt: number
    readonly updatedAt: number
}

interface SubscriptionSecretRow {
    readonly id: string
    readonly projectId: string
    readonly secretVersion: number
    readonly secretEncryptionVersion: number
    readonly secretEncryptionKeyId: string
    readonly secretCiphertext: Uint8Array
    readonly secretNonce: Uint8Array
    readonly previousSecretVersion: number | null
    readonly previousSecretEncryptionVersion: number | null
    readonly previousSecretEncryptionKeyId: string | null
    readonly previousSecretCiphertext: Uint8Array | null
    readonly previousSecretNonce: Uint8Array | null
    readonly previousSecretExpiresAt: number | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface DeliveryRow {
    readonly id: string
    readonly projectId: string
    readonly subscriptionId: string
    readonly eventId: string
    readonly eventSequence: number | null
    readonly eventType: string
    readonly attemptNumber: number
    readonly status: WebhookDeliveryStatus
    readonly responseStatus: number | null
    readonly durationMs: number | null
    readonly responseExcerpt: string | null
    readonly nextAttemptAt: number | null
    readonly manual: number
    readonly createdAt: number
}

export interface WebhookSubscription {
    readonly id: string
    readonly projectId: string
    readonly url: string
    readonly events: readonly WebhookEventType[]
    readonly state: WebhookSubscriptionState
    readonly pausedReason: string | null
    readonly cursorSequence: number
    readonly secretVersion: number
    readonly previousSecretExpiresAt: number | null
    readonly createdByActorId: string
    readonly updatedByActorId: string
    readonly createdAt: number
    readonly updatedAt: number
}

export interface CreatedWebhookSubscription {
    readonly subscription: WebhookSubscription
    readonly secret: string
}

export interface RotatedWebhookSecret {
    readonly subscription: WebhookSubscription
    readonly secret: string
    readonly previousSecretExpiresAt: number
}

export interface WebhookSigningSecrets {
    readonly current: string
    readonly previous: string | null
    readonly previousExpiresAt: number | null
}

export interface WebhookDelivery {
    readonly id: string
    readonly projectId: string
    readonly subscriptionId: string
    readonly eventId: string
    readonly eventSequence: number | null
    readonly eventType: string
    readonly attemptNumber: number
    readonly status: WebhookDeliveryStatus
    readonly responseStatus: number | null
    readonly durationMs: number | null
    readonly responseExcerpt: string | null
    readonly nextAttemptAt: number | null
    /** Sent by a person (test or redelivery), outside the automatic retry cycle. */
    readonly manual: boolean
    readonly createdAt: number
}

export interface CreateWebhookSubscriptionInput {
    readonly projectId: string
    readonly subjectId: string
    readonly url: string
    readonly events: readonly WebhookEventType[]
}

export interface UpdateWebhookSubscriptionInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly subjectId: string
    readonly url?: string
    readonly events?: readonly WebhookEventType[]
}

export interface PauseWebhookSubscriptionInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly subjectId: string
    readonly reason?: string | null
}

export interface ResumeWebhookSubscriptionInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly subjectId: string
}

export interface RotateWebhookSecretInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly subjectId: string
}

export interface RecordWebhookDeliveryInput {
    readonly deliveryId?: string
    readonly projectId: string
    readonly subscriptionId: string
    readonly eventId: string
    readonly eventSequence?: number | null
    readonly eventType: string
    readonly attemptNumber: number
    readonly status: WebhookDeliveryStatus
    readonly responseStatus?: number | null
    readonly durationMs?: number | null
    readonly responseExcerpt?: string | null
    readonly nextAttemptAt?: number | null
    readonly manual?: boolean
    readonly createdAt?: number
}

export interface ListWebhookDeliveriesInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly subjectId: string
    readonly limit?: number
}

export interface WebhookJournalRow extends WebhookEventJournalRow {
    readonly sequence: number
    readonly actorId: string
}

export interface AdvanceWebhookCursorInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly expectedCursorSequence: number
    readonly nextCursorSequence: number
}

export interface PauseWebhookWithReasonInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly reason: string
    readonly pausedAt?: number
}

export interface PauseWebhookWithReasonResult {
    readonly subscription: WebhookSubscription
    readonly notifiedOwnerUserIds: readonly string[]
}

export interface ClaimWebhookDeliveryAttemptInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly eventId: string
    readonly eventSequence: number
    readonly eventType: string
    readonly attemptNumber: number
    readonly deliveryId?: string
    readonly createdAt?: number
    readonly leaseDurationMs?: number
}

export type ClaimWebhookDeliveryAttemptResult =
    | {
          readonly kind: 'claimed'
          readonly delivery: WebhookDelivery
      }
    | {
          readonly kind: 'leased'
          readonly leaseExpiresAt: number
      }
    | {
          readonly kind: 'skipped'
      }

export interface CompleteWebhookDeliveryAttemptInput {
    readonly projectId: string
    readonly subscriptionId: string
    readonly deliveryId: string
    readonly expectedCursorSequence: number
    readonly eventSequence: number
    readonly status: 'delivered' | 'retrying' | 'failed'
    readonly responseStatus?: number | null
    readonly durationMs?: number | null
    readonly responseExcerpt?: string | null
    readonly nextAttemptAt?: number | null
    readonly completedAt?: number
    readonly pauseReason?: string | null
}

export interface WebhookStoreOptions {
    readonly cipher: WebhookSecretCipher
    readonly createId?: () => string
    readonly generateSecret?: () => string
    readonly now?: () => number
    readonly rotationWindowMs?: number
    readonly validateEventType?: (value: string) => boolean
}

const textEncoder = new TextEncoder()

export function generateWebhookSecret(): string {
    return `whsec_${randomBytes(32).toString('base64url')}`
}

export function truncateWebhookResponseExcerpt(
    value: string | null | undefined,
    maxBytes = WEBHOOK_RESPONSE_EXCERPT_MAX_BYTES
): string | null {
    if (value === null || value === undefined) return null
    if (textEncoder.encode(value).byteLength <= maxBytes) return value

    let out = ''
    let used = 0
    for (const char of value) {
        const size = textEncoder.encode(char).byteLength
        if (used + size > maxBytes) break
        out += char
        used += size
    }
    return out
}

export function createWebhookStore(database: DatabaseHandle, options: WebhookStoreOptions) {
    const sql = database.sql
    const cipher = options.cipher
    const createId = options.createId ?? (() => crypto.randomUUID())
    const generateSecret = options.generateSecret ?? generateWebhookSecret
    const now = options.now ?? Date.now
    const rotationWindowMs = options.rotationWindowMs ?? WEBHOOK_SECRET_ROTATION_WINDOW_MS
    const validateEventType = options.validateEventType ?? isWebhookEventType

    const loadHumanActorStatement = sql.statement<
        HumanActorRow,
        [projectId: string, subjectId: string]
    >(`
        select id from actors
        where project_id = ?1 and subject_id = ?2 and kind = 'human'
        order by created_at, id limit 1
    `)

    const maxProjectJournalSequenceStatement = sql.statement<
        { readonly maxSequence: number },
        [projectId: string]
    >(`
        select coalesce(max(sequence), 0) as maxSequence
        from audit_events
        where project_id = ?1
    `)

    const insertSubscriptionStatement = sql.statement<
        { readonly changes: number },
        [
            id: string,
            projectId: string,
            url: string,
            eventsJson: string,
            secretEncryptionVersion: number,
            secretEncryptionKeyId: string,
            secretCiphertext: Uint8Array,
            secretNonce: Uint8Array,
            cursorSequence: number,
            actorId: string,
            createdAt: number,
        ]
    >(`
        insert into webhook_subscriptions (
            id,
            project_id,
            url,
            events_json,
            secret_version,
            secret_encryption_version,
            secret_encryption_key_id,
            secret_ciphertext,
            secret_nonce,
            state,
            cursor_sequence,
            created_by_actor_id,
            updated_by_actor_id,
            created_at,
            updated_at
        ) values (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8, 'active', ?9, ?10, ?10, ?11, ?11)
    `)

    const loadSubscriptionStatement = sql.statement<
        SubscriptionRow,
        [projectId: string, subscriptionId: string]
    >(subscriptionSelect('where project_id = ?1 and id = ?2'))

    const listSubscriptionsStatement = sql.statement<SubscriptionRow, [projectId: string]>(
        subscriptionSelect('where project_id = ?1 order by created_at desc, id desc')
    )

    const loadSubscriptionSecretsStatement = sql.statement<
        SubscriptionSecretRow,
        [projectId: string, subscriptionId: string]
    >(`
        select
            id,
            project_id as projectId,
            secret_version as secretVersion,
            secret_encryption_version as secretEncryptionVersion,
            secret_encryption_key_id as secretEncryptionKeyId,
            secret_ciphertext as secretCiphertext,
            secret_nonce as secretNonce,
            previous_secret_version as previousSecretVersion,
            previous_secret_encryption_version as previousSecretEncryptionVersion,
            previous_secret_encryption_key_id as previousSecretEncryptionKeyId,
            previous_secret_ciphertext as previousSecretCiphertext,
            previous_secret_nonce as previousSecretNonce,
            previous_secret_expires_at as previousSecretExpiresAt,
            created_at as createdAt,
            updated_at as updatedAt
        from webhook_subscriptions
        where project_id = ?1 and id = ?2
    `)

    const updateSubscriptionStatement = sql.statement<
        { readonly changes: number },
        [
            url: string,
            eventsJson: string,
            updatedByActorId: string,
            updatedAt: number,
            projectId: string,
            subscriptionId: string,
        ]
    >(`
        update webhook_subscriptions
        set url = ?1,
            events_json = ?2,
            updated_by_actor_id = ?3,
            updated_at = ?4
        where project_id = ?5 and id = ?6
    `)

    const pauseSubscriptionStatement = sql.statement<
        { readonly changes: number },
        [
            pausedReason: string | null,
            updatedByActorId: string,
            updatedAt: number,
            projectId: string,
            subscriptionId: string,
        ]
    >(`
        update webhook_subscriptions
        set state = 'paused',
            paused_reason = ?1,
            updated_by_actor_id = ?2,
            updated_at = ?3
        where project_id = ?4 and id = ?5
    `)

    const resumeSubscriptionStatement = sql.statement<
        { readonly changes: number },
        [updatedByActorId: string, updatedAt: number, projectId: string, subscriptionId: string]
    >(`
        update webhook_subscriptions
        set state = 'active',
            paused_reason = null,
            updated_by_actor_id = ?1,
            updated_at = ?2
        where project_id = ?3 and id = ?4
    `)

    const rotateSecretStatement = sql.statement<
        { readonly changes: number },
        [
            nextSecretVersion: number,
            encryptionVersion: number,
            encryptionKeyId: string,
            ciphertext: Uint8Array,
            nonce: Uint8Array,
            previousSecretExpiresAt: number,
            updatedByActorId: string,
            updatedAt: number,
            projectId: string,
            subscriptionId: string,
            expectedSecretVersion: number,
        ]
    >(`
        update webhook_subscriptions
        set previous_secret_version = secret_version,
            previous_secret_encryption_version = secret_encryption_version,
            previous_secret_encryption_key_id = secret_encryption_key_id,
            previous_secret_ciphertext = secret_ciphertext,
            previous_secret_nonce = secret_nonce,
            previous_secret_expires_at = ?6,
            secret_version = ?1,
            secret_encryption_version = ?2,
            secret_encryption_key_id = ?3,
            secret_ciphertext = ?4,
            secret_nonce = ?5,
            updated_by_actor_id = ?7,
            updated_at = ?8
        where project_id = ?9
          and id = ?10
          and secret_version = ?11
    `)

    const deleteSubscriptionStatement = sql.statement<
        { readonly changes: number },
        [projectId: string, subscriptionId: string]
    >(`
        delete from webhook_subscriptions
        where project_id = ?1 and id = ?2
    `)

    const subscriptionExistsStatement = sql.statement<
        { readonly id: string },
        [projectId: string, subscriptionId: string]
    >(`
        select id from webhook_subscriptions
        where project_id = ?1 and id = ?2
    `)

    const insertDeliveryStatement = sql.statement<
        { readonly changes: number },
        [
            id: string,
            projectId: string,
            subscriptionId: string,
            eventId: string,
            eventSequence: number | null,
            eventType: string,
            attemptNumber: number,
            status: WebhookDeliveryStatus,
            responseStatus: number | null,
            durationMs: number | null,
            responseExcerpt: string | null,
            nextAttemptAt: number | null,
            createdAt: number,
            manual: number,
        ]
    >(`
        insert into webhook_deliveries (
            id,
            project_id,
            subscription_id,
            event_id,
            event_sequence,
            event_type,
            attempt_number,
            status,
            response_status,
            duration_ms,
            response_excerpt,
            next_attempt_at,
            created_at,
            manual
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
    `)

    const pruneDeliveriesStatement = sql.statement<
        { readonly changes: number },
        [projectId: string, subscriptionId: string, keepLimit: number]
    >(`
        delete from webhook_deliveries
        where project_id = ?1
          and subscription_id = ?2
          and id not in (
              select id from webhook_deliveries
              where project_id = ?1 and subscription_id = ?2
              order by created_at desc, id desc
              limit ?3
          )
    `)

    const loadDeliveryStatement = sql.statement<
        DeliveryRow,
        [projectId: string, subscriptionId: string, deliveryId: string]
    >(deliverySelect('where project_id = ?1 and subscription_id = ?2 and id = ?3'))

    const listDeliveriesStatement = sql.statement<
        DeliveryRow,
        [projectId: string, subscriptionId: string, limit: number]
    >(
        deliverySelect(
            'where project_id = ?1 and subscription_id = ?2 order by created_at desc, id desc limit ?3'
        )
    )

    const listProjectIdsWithActiveSubscriptionsStatement = sql.statement<
        { readonly projectId: string },
        []
    >(`
        select distinct project_id as projectId
        from webhook_subscriptions
        where state = 'active'
        order by project_id asc
    `)

    const listActiveSubscriptionsByProjectStatement = sql.statement<
        SubscriptionRow,
        [projectId: string]
    >(
        subscriptionSelect(
            "where project_id = ?1 and state = 'active' order by created_at asc, id asc"
        )
    )

    const listAllActiveSubscriptionsStatement = sql.statement<SubscriptionRow, []>(
        subscriptionSelect("where state = 'active' order by project_id asc, created_at asc, id asc")
    )

    const readJournalEventsAfterStatement = sql.statement<
        {
            readonly sequence: number
            readonly id: string
            readonly projectId: string
            readonly actorId: string
            readonly action: string
            readonly entityType: string
            readonly entityId: string
            readonly metadataJson: string | null
            readonly createdAt: number
        },
        [projectId: string, afterSequence: number, limit: number]
    >(`
        select
            sequence,
            id,
            project_id as projectId,
            actor_id as actorId,
            action,
            entity_type as entityType,
            entity_id as entityId,
            metadata_json as metadataJson,
            created_at as createdAt
        from audit_events
        where project_id = ?1
          and sequence > ?2
        order by sequence asc
        limit ?3
    `)

    const readJournalEventBySequenceStatement = sql.statement<
        {
            readonly sequence: number
            readonly id: string
            readonly projectId: string
            readonly actorId: string
            readonly action: string
            readonly entityType: string
            readonly entityId: string
            readonly metadataJson: string | null
            readonly createdAt: number
        },
        [projectId: string, sequence: number]
    >(`
        select
            sequence,
            id,
            project_id as projectId,
            actor_id as actorId,
            action,
            entity_type as entityType,
            entity_id as entityId,
            metadata_json as metadataJson,
            created_at as createdAt
        from audit_events
        where project_id = ?1
          and sequence = ?2
        limit 1
    `)

    const readJournalEventByIdStatement = sql.statement<
        {
            readonly sequence: number
            readonly id: string
            readonly projectId: string
            readonly actorId: string
            readonly action: string
            readonly entityType: string
            readonly entityId: string
            readonly metadataJson: string | null
            readonly createdAt: number
        },
        [projectId: string, id: string]
    >(`
        select
            sequence,
            id,
            project_id as projectId,
            actor_id as actorId,
            action,
            entity_type as entityType,
            entity_id as entityId,
            metadata_json as metadataJson,
            created_at as createdAt
        from audit_events
        where project_id = ?1
          and id = ?2
        limit 1
    `)

    const advanceCursorStatement = sql.statement<
        { readonly changes: number },
        [
            nextCursorSequence: number,
            updatedAt: number,
            projectId: string,
            subscriptionId: string,
            expectedCursorSequence: number,
        ]
    >(`
        update webhook_subscriptions
        set cursor_sequence = ?1,
            updated_at = case when updated_at > ?2 then updated_at else ?2 end
        where project_id = ?3
          and id = ?4
          and state = 'active'
          and cursor_sequence = ?5
    `)

    const listDeliveriesForEventStatement = sql.statement<
        DeliveryRow,
        [projectId: string, subscriptionId: string, eventId: string]
    >(
        deliverySelect(
            'where project_id = ?1 and subscription_id = ?2 and event_id = ?3 order by attempt_number asc, created_at asc, id asc'
        )
    )

    const getNextRetryAtStatement = sql.statement<{ readonly nextAttemptAt: number | null }, []>(`
        select min(d.next_attempt_at) as nextAttemptAt
        from webhook_deliveries as d
        inner join webhook_subscriptions as s
            on s.id = d.subscription_id
           and s.project_id = d.project_id
        where s.state = 'active'
          and d.status in ('retrying', 'pending')
          and d.next_attempt_at is not null
          and (d.event_sequence is null or d.event_sequence > s.cursor_sequence)
    `)

    const listPendingDeliveriesForSubscriptionStatement = sql.statement<
        DeliveryRow,
        [projectId: string, subscriptionId: string]
    >(
        deliverySelect(
            "where project_id = ?1 and subscription_id = ?2 and status = 'pending' order by created_at asc, id asc"
        )
    )

    const expirePendingDeliveryStatement = sql.statement<
        { readonly changes: number },
        [
            nextAttemptAt: number,
            responseExcerpt: string,
            projectId: string,
            subscriptionId: string,
            deliveryId: string,
        ]
    >(`
        update webhook_deliveries
        set status = 'retrying',
            next_attempt_at = case when created_at > ?1 then created_at else ?1 end,
            response_excerpt = ?2
        where project_id = ?3
          and subscription_id = ?4
          and id = ?5
          and status = 'pending'
    `)

    const updatePendingDeliveryStatement = sql.statement<
        { readonly changes: number },
        [
            status: WebhookDeliveryStatus,
            responseStatus: number | null,
            durationMs: number | null,
            responseExcerpt: string | null,
            nextAttemptAt: number | null,
            projectId: string,
            subscriptionId: string,
            deliveryId: string,
        ]
    >(`
        update webhook_deliveries
        set status = ?1,
            response_status = ?2,
            duration_ms = ?3,
            response_excerpt = ?4,
            next_attempt_at = ?5
        where project_id = ?6
          and subscription_id = ?7
          and id = ?8
          and status = 'pending'
    `)

    const loadActorByIdStatement = sql.statement<
        { readonly id: string; readonly subjectId: string | null; readonly kind: string },
        [projectId: string, actorId: string]
    >(`
        select id, subject_id as subjectId, kind
        from actors
        where project_id = ?1 and id = ?2
        limit 1
    `)

    const loadSystemActorStatement = sql.statement<{ readonly id: string }, [projectId: string]>(`
        select id from actors
        where project_id = ?1 and kind = 'system'
        order by created_at, id limit 1
    `)

    const loadUserPreferenceStatement = sql.statement<
        { readonly enabled: number },
        [userId: string, kind: string]
    >(`
        select in_app_enabled as enabled
        from notification_user_preferences
        where user_id = ?1 and kind = ?2
    `)

    const loadProjectPreferenceStatement = sql.statement<
        { readonly enabled: number },
        [projectId: string, actorId: string, kind: string]
    >(`
        select in_app_enabled as enabled
        from notification_preferences
        where project_id = ?1 and recipient_actor_id = ?2 and kind = ?3
    `)

    const insertNotificationStatement = sql.statement<
        { readonly changes: number },
        [
            id: string,
            projectId: string,
            recipientUserId: string,
            recipientActorId: string,
            sourceEventId: string,
            kind: string,
            severity: string,
            subjectType: string,
            subjectId: string,
            title: string,
            body: string,
            createdAt: number,
        ]
    >(`
        insert into notifications (
            id, project_id, recipient_user_id, recipient_actor_id, source_event_id,
            kind, severity, subject_type, subject_id, title, body, created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
        on conflict(recipient_user_id, project_id, source_event_id) do nothing
    `)

    const access = createAccessStore(database, { createId, now })
    const journal = createEventJournalStore(database, { createId })

    const store = {
        async create(
            input: CreateWebhookSubscriptionInput
        ): Promise<CreatedWebhookSubscription | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const url = normalizeWebhookUrl(input.url)
            const events = normalizeWebhookEvents(input.events, validateEventType)

            const actor = await loadHumanActorStatement.get(projectId, subjectId)
            if (actor === null) return null

            const subscriptionId = createId()
            const secret = requireNonBlank(generateSecret(), 'webhook secret')
            const envelope = await cipher.encrypt(
                { recordId: subscriptionId, purpose: [projectId, '1'] },
                secret
            )

            const stored = await database.sql.transaction(async () => {
                const currentActor = await loadHumanActorStatement.get(projectId, subjectId)
                if (currentActor === null) return null
                const timestamp = requireTimestamp(now(), 'now')
                const cursorRow = await maxProjectJournalSequenceStatement.get(projectId)
                const cursorSequence = Number(cursorRow?.maxSequence ?? 0)
                await insertSubscriptionStatement.run(
                    subscriptionId,
                    projectId,
                    url,
                    JSON.stringify(events),
                    envelope.version,
                    envelope.keyId,
                    envelope.ciphertext,
                    envelope.nonce,
                    cursorSequence,
                    currentActor.id,
                    timestamp
                )
                return await loadSubscriptionStatement.get(projectId, subscriptionId)
            }, 'immediate')

            if (stored === null) return null
            return {
                subscription: toSubscription(stored, now()),
                secret,
            }
        },

        async list(
            projectId: string,
            subjectId: string
        ): Promise<readonly WebhookSubscription[] | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
            return database.sql.transaction(async () => {
                const actor = await loadHumanActorStatement.get(
                    normalizedProjectId,
                    normalizedSubjectId
                )
                if (actor === null) return null
                const timestamp = now()
                return (await listSubscriptionsStatement.all(normalizedProjectId)).map(row =>
                    toSubscription(row, timestamp)
                )
            }, 'deferred')
        },

        async get(
            projectId: string,
            subscriptionId: string,
            subjectId: string
        ): Promise<WebhookSubscription | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubscriptionId = requireNonBlank(subscriptionId, 'subscriptionId')
            const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
            return database.sql.transaction(async () => {
                const actor = await loadHumanActorStatement.get(
                    normalizedProjectId,
                    normalizedSubjectId
                )
                if (actor === null) return null
                const row = await loadSubscriptionStatement.get(
                    normalizedProjectId,
                    normalizedSubscriptionId
                )
                return row === null ? null : toSubscription(row, now())
            }, 'deferred')
        },

        async update(input: UpdateWebhookSubscriptionInput): Promise<WebhookSubscription | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            if (input.url === undefined && input.events === undefined) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'Webhook update must specify url or events'
                )
            }
            const nextUrl = input.url === undefined ? undefined : normalizeWebhookUrl(input.url)
            const nextEvents =
                input.events === undefined
                    ? undefined
                    : normalizeWebhookEvents(input.events, validateEventType)

            return database.sql.transaction(async () => {
                const actor = await loadHumanActorStatement.get(projectId, subjectId)
                if (actor === null) return null
                const existing = await loadSubscriptionStatement.get(projectId, subscriptionId)
                if (existing === null) return null

                const timestamp = Math.max(requireTimestamp(now(), 'now'), existing.createdAt)
                await updateSubscriptionStatement.run(
                    nextUrl ?? existing.url,
                    nextEvents === undefined ? existing.eventsJson : JSON.stringify(nextEvents),
                    actor.id,
                    timestamp,
                    projectId,
                    subscriptionId
                )
                const updated = await loadSubscriptionStatement.get(projectId, subscriptionId)
                return updated === null ? null : toSubscription(updated, timestamp)
            }, 'immediate')
        },

        async pause(input: PauseWebhookSubscriptionInput): Promise<WebhookSubscription | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const reason = normalizePausedReason(input.reason)

            return database.sql.transaction(async () => {
                const actor = await loadHumanActorStatement.get(projectId, subjectId)
                if (actor === null) return null
                const existing = await loadSubscriptionStatement.get(projectId, subscriptionId)
                if (existing === null) return null

                const timestamp = Math.max(requireTimestamp(now(), 'now'), existing.createdAt)
                await pauseSubscriptionStatement.run(
                    reason,
                    actor.id,
                    timestamp,
                    projectId,
                    subscriptionId
                )
                const updated = await loadSubscriptionStatement.get(projectId, subscriptionId)
                return updated === null ? null : toSubscription(updated, timestamp)
            }, 'immediate')
        },

        async resume(input: ResumeWebhookSubscriptionInput): Promise<WebhookSubscription | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')

            return database.sql.transaction(async () => {
                const actor = await loadHumanActorStatement.get(projectId, subjectId)
                if (actor === null) return null
                const existing = await loadSubscriptionStatement.get(projectId, subscriptionId)
                if (existing === null) return null

                const timestamp = Math.max(requireTimestamp(now(), 'now'), existing.createdAt)
                await resumeSubscriptionStatement.run(
                    actor.id,
                    timestamp,
                    projectId,
                    subscriptionId
                )
                recordDatabaseCommitProject(database, projectId)
                const updated = await loadSubscriptionStatement.get(projectId, subscriptionId)
                return updated === null ? null : toSubscription(updated, timestamp)
            }, 'immediate')
        },

        async rotateSecret(input: RotateWebhookSecretInput): Promise<RotatedWebhookSecret | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')

            const actor = await loadHumanActorStatement.get(projectId, subjectId)
            if (actor === null) return null
            const existing = await loadSubscriptionStatement.get(projectId, subscriptionId)
            if (existing === null) return null

            const nextSecretVersion = existing.secretVersion + 1
            const secret = requireNonBlank(generateSecret(), 'webhook secret')
            const envelope = await cipher.encrypt(
                { recordId: subscriptionId, purpose: [projectId, String(nextSecretVersion)] },
                secret
            )

            const rotated = await database.sql.transaction(async () => {
                const currentActor = await loadHumanActorStatement.get(projectId, subjectId)
                if (currentActor === null) return null
                const current = await loadSubscriptionStatement.get(projectId, subscriptionId)
                if (current === null) return null
                if (current.secretVersion !== existing.secretVersion) {
                    throw new DomainInvariantError(
                        'write_conflict',
                        'Webhook subscription secret changed during rotation'
                    )
                }

                const timestamp = Math.max(requireTimestamp(now(), 'now'), current.createdAt)
                const previousSecretExpiresAt = timestamp + rotationWindowMs
                const result = await rotateSecretStatement.run(
                    nextSecretVersion,
                    envelope.version,
                    envelope.keyId,
                    envelope.ciphertext,
                    envelope.nonce,
                    previousSecretExpiresAt,
                    currentActor.id,
                    timestamp,
                    projectId,
                    subscriptionId,
                    existing.secretVersion
                )
                if (result.changes !== 1) {
                    throw new DomainInvariantError(
                        'write_conflict',
                        'Webhook subscription secret changed during rotation'
                    )
                }
                const updated = await loadSubscriptionStatement.get(projectId, subscriptionId)
                if (updated === null) return null
                return {
                    subscription: toSubscription(updated, timestamp),
                    previousSecretExpiresAt,
                }
            }, 'immediate')

            if (rotated === null) return null
            return {
                subscription: rotated.subscription,
                secret,
                previousSecretExpiresAt: rotated.previousSecretExpiresAt,
            }
        },

        async delete(
            projectId: string,
            subscriptionId: string,
            subjectId: string
        ): Promise<boolean | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubscriptionId = requireNonBlank(subscriptionId, 'subscriptionId')
            const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')

            return database.sql.transaction(async () => {
                const actor = await loadHumanActorStatement.get(
                    normalizedProjectId,
                    normalizedSubjectId
                )
                if (actor === null) return null
                const result = await deleteSubscriptionStatement.run(
                    normalizedProjectId,
                    normalizedSubscriptionId
                )
                return result.changes === 1
            }, 'immediate')
        },

        async recordDelivery(input: RecordWebhookDeliveryInput): Promise<WebhookDelivery | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const eventId = requireNonBlank(input.eventId, 'eventId')
            const eventType = requireNonBlank(input.eventType, 'eventType')
            const eventSequence = normalizeOptionalPositiveInteger(
                input.eventSequence,
                'eventSequence'
            )
            const attemptNumber = requirePositiveInteger(input.attemptNumber, 'attemptNumber')
            if (!validDeliveryStatuses.has(input.status)) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'Webhook delivery status is invalid'
                )
            }
            const responseStatus = normalizeOptionalHttpStatus(input.responseStatus)
            const durationMs = normalizeOptionalNonNegativeInteger(input.durationMs, 'durationMs')
            const responseExcerpt = truncateWebhookResponseExcerpt(input.responseExcerpt)
            const createdAt = requireTimestamp(input.createdAt ?? now(), 'createdAt')
            const nextAttemptAt =
                input.nextAttemptAt === null || input.nextAttemptAt === undefined
                    ? null
                    : Math.max(requireTimestamp(input.nextAttemptAt, 'nextAttemptAt'), createdAt)
            const deliveryId =
                input.deliveryId === undefined
                    ? createId()
                    : requireNonBlank(input.deliveryId, 'deliveryId')

            return database.sql.transaction(async () => {
                const exists = await subscriptionExistsStatement.get(projectId, subscriptionId)
                if (exists === null) return null
                await insertDeliveryStatement.run(
                    deliveryId,
                    projectId,
                    subscriptionId,
                    eventId,
                    eventSequence,
                    eventType,
                    attemptNumber,
                    input.status,
                    responseStatus,
                    durationMs,
                    responseExcerpt,
                    nextAttemptAt,
                    createdAt,
                    input.manual === true ? 1 : 0
                )
                await pruneDeliveriesStatement.run(
                    projectId,
                    subscriptionId,
                    WEBHOOK_DELIVERY_HISTORY_LIMIT
                )
                const stored = await loadDeliveryStatement.get(
                    projectId,
                    subscriptionId,
                    deliveryId
                )
                return stored === null ? null : toDelivery(stored)
            }, 'immediate')
        },

        async listDeliveries(
            input: ListWebhookDeliveriesInput
        ): Promise<readonly WebhookDelivery[] | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const limit = normalizeDeliveryListLimit(input.limit)

            return database.sql.transaction(async () => {
                const actor = await loadHumanActorStatement.get(projectId, subjectId)
                if (actor === null) return null
                const exists = await subscriptionExistsStatement.get(projectId, subscriptionId)
                if (exists === null) return null
                return (await listDeliveriesStatement.all(projectId, subscriptionId, limit)).map(
                    toDelivery
                )
            }, 'deferred')
        },

        async getDelivery(
            projectId: string,
            subscriptionId: string,
            deliveryId: string,
            subjectId?: string
        ): Promise<WebhookDelivery | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubscriptionId = requireNonBlank(subscriptionId, 'subscriptionId')
            const normalizedDeliveryId = requireNonBlank(deliveryId, 'deliveryId')
            const normalizedSubjectId =
                subjectId === undefined ? undefined : requireNonBlank(subjectId, 'subjectId')

            return database.sql.transaction(async () => {
                if (normalizedSubjectId !== undefined) {
                    const actor = await loadHumanActorStatement.get(
                        normalizedProjectId,
                        normalizedSubjectId
                    )
                    if (actor === null) return null
                }
                const row = await loadDeliveryStatement.get(
                    normalizedProjectId,
                    normalizedSubscriptionId,
                    normalizedDeliveryId
                )
                return row === null ? null : toDelivery(row)
            }, 'deferred')
        },

        async readJournalEvent(input: {
            readonly projectId: string
            readonly sequence?: number | null
            readonly eventId?: string | null
        }): Promise<WebhookJournalRow | null> {
            const normalizedProjectId = requireNonBlank(input.projectId, 'projectId')
            if (input.sequence !== undefined && input.sequence !== null) {
                const sequence = requirePositiveInteger(input.sequence, 'sequence')
                const row = await readJournalEventBySequenceStatement.get(
                    normalizedProjectId,
                    sequence
                )
                if (row !== null) {
                    return toJournalRow(row)
                }
            }
            if (input.eventId !== undefined && input.eventId !== null) {
                const trimmed = requireNonBlank(input.eventId, 'eventId')
                const rawId = trimmed.startsWith('evt_') ? trimmed.slice(4) : trimmed
                const row =
                    (await readJournalEventByIdStatement.get(normalizedProjectId, rawId)) ??
                    (rawId === trimmed
                        ? null
                        : await readJournalEventByIdStatement.get(normalizedProjectId, trimmed))
                if (row !== null) {
                    return toJournalRow(row)
                }
            }
            return null
        },

        async resolveSigningSecrets(
            projectId: string,
            subscriptionId: string,
            at = now()
        ): Promise<WebhookSigningSecrets | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubscriptionId = requireNonBlank(subscriptionId, 'subscriptionId')
            const timestamp = requireTimestamp(at, 'at')

            const row = await loadSubscriptionSecretsStatement.get(
                normalizedProjectId,
                normalizedSubscriptionId
            )
            if (row === null) return null

            const current = await cipher.decrypt(
                { recordId: row.id, purpose: [row.projectId, String(row.secretVersion)] },
                {
                    version: row.secretEncryptionVersion as 1,
                    keyId: row.secretEncryptionKeyId,
                    ciphertext: row.secretCiphertext,
                    nonce: row.secretNonce,
                }
            )

            const hasValidPrevious =
                row.previousSecretVersion !== null &&
                row.previousSecretEncryptionVersion !== null &&
                row.previousSecretEncryptionKeyId !== null &&
                row.previousSecretCiphertext !== null &&
                row.previousSecretNonce !== null &&
                row.previousSecretExpiresAt !== null &&
                row.previousSecretExpiresAt > timestamp

            if (!hasValidPrevious) {
                return { current, previous: null, previousExpiresAt: null }
            }

            const previous = await cipher.decrypt(
                { recordId: row.id, purpose: [row.projectId, String(row.previousSecretVersion)] },
                {
                    version: row.previousSecretEncryptionVersion as 1,
                    keyId: row.previousSecretEncryptionKeyId,
                    ciphertext: row.previousSecretCiphertext,
                    nonce: row.previousSecretNonce,
                }
            )

            return {
                current,
                previous,
                previousExpiresAt: row.previousSecretExpiresAt,
            }
        },

        async listProjectIdsWithActiveSubscriptions(): Promise<readonly string[]> {
            return (await listProjectIdsWithActiveSubscriptionsStatement.all()).map(
                row => row.projectId
            )
        },

        async listActiveSubscriptions(projectId?: string): Promise<readonly WebhookSubscription[]> {
            const timestamp = now()
            if (projectId !== undefined) {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                return (
                    await listActiveSubscriptionsByProjectStatement.all(normalizedProjectId)
                ).map(row => toSubscription(row, timestamp))
            }
            return (await listAllActiveSubscriptionsStatement.all()).map(row =>
                toSubscription(row, timestamp)
            )
        },

        async getById(
            projectId: string,
            subscriptionId: string
        ): Promise<WebhookSubscription | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubscriptionId = requireNonBlank(subscriptionId, 'subscriptionId')
            const row = await loadSubscriptionStatement.get(
                normalizedProjectId,
                normalizedSubscriptionId
            )
            return row === null ? null : toSubscription(row, now())
        },

        async readJournalEventsAfter(
            projectId: string,
            afterSequence: number,
            limit = 100
        ): Promise<readonly WebhookJournalRow[]> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedAfter =
                normalizeOptionalNonNegativeInteger(afterSequence, 'afterSequence') ?? 0
            const normalizedLimit = requirePositiveInteger(limit, 'limit')
            const rows = await readJournalEventsAfterStatement.all(
                normalizedProjectId,
                normalizedAfter,
                normalizedLimit
            )
            return rows.map(toJournalRow)
        },

        async advanceCursor(input: AdvanceWebhookCursorInput): Promise<boolean> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const expectedCursorSequence =
                normalizeOptionalNonNegativeInteger(
                    input.expectedCursorSequence,
                    'expectedCursorSequence'
                ) ?? 0
            const nextCursorSequence = requirePositiveInteger(
                input.nextCursorSequence,
                'nextCursorSequence'
            )
            if (nextCursorSequence <= expectedCursorSequence) {
                return false
            }
            const timestamp = requireTimestamp(now(), 'now')
            const result = await advanceCursorStatement.run(
                nextCursorSequence,
                timestamp,
                projectId,
                subscriptionId,
                expectedCursorSequence
            )
            return result.changes === 1
        },

        async listDeliveriesForEvent(
            projectId: string,
            subscriptionId: string,
            eventId: string
        ): Promise<readonly WebhookDelivery[]> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubscriptionId = requireNonBlank(subscriptionId, 'subscriptionId')
            const normalizedEventId = requireNonBlank(eventId, 'eventId')
            const rows = await listDeliveriesForEventStatement.all(
                normalizedProjectId,
                normalizedSubscriptionId,
                normalizedEventId
            )
            return rows.map(toDelivery)
        },

        async getNextRetryAt(): Promise<number | null> {
            const row = await getNextRetryAtStatement.get()
            const nextAttemptAt = row?.nextAttemptAt ?? null
            return nextAttemptAt === null ? null : Number(nextAttemptAt)
        },

        async pauseWithSystemReason(
            input: PauseWebhookWithReasonInput
        ): Promise<PauseWebhookWithReasonResult | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const reason = normalizePausedReason(requireNonBlank(input.reason, 'reason'))

            return database.sql.transaction(async () => {
                return pauseSubscriptionAndNotifyOwners(
                    projectId,
                    subscriptionId,
                    reason ?? WEBHOOK_PAUSED_AFTER_RETRIES_REASON,
                    input.pausedAt
                )
            }, 'immediate')
        },

        async claimDeliveryAttempt(
            input: ClaimWebhookDeliveryAttemptInput
        ): Promise<ClaimWebhookDeliveryAttemptResult> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const eventId = requireNonBlank(input.eventId, 'eventId')
            const eventType = requireNonBlank(input.eventType, 'eventType')
            const eventSequence = requirePositiveInteger(input.eventSequence, 'eventSequence')
            const attemptNumber = requirePositiveInteger(input.attemptNumber, 'attemptNumber')
            const createdAt = requireTimestamp(input.createdAt ?? now(), 'createdAt')
            const leaseDurationMs = requirePositiveInteger(
                input.leaseDurationMs ?? WEBHOOK_DELIVERY_LEASE_MS,
                'leaseDurationMs'
            )
            const deliveryId =
                input.deliveryId === undefined
                    ? createId()
                    : requireNonBlank(input.deliveryId, 'deliveryId')
            const leaseExpiresAt = createdAt + leaseDurationMs

            return database.sql.transaction(async () => {
                const subscription = await loadSubscriptionStatement.get(projectId, subscriptionId)
                if (
                    subscription === null ||
                    subscription.state !== 'active' ||
                    subscription.cursorSequence >= eventSequence
                ) {
                    return { kind: 'skipped' } as const
                }

                const pendingDeliveries = await listPendingDeliveriesForSubscriptionStatement.all(
                    projectId,
                    subscriptionId
                )
                for (const pending of pendingDeliveries) {
                    if (pending.nextAttemptAt !== null && pending.nextAttemptAt > createdAt) {
                        return {
                            kind: 'leased',
                            leaseExpiresAt: pending.nextAttemptAt,
                        } as const
                    }
                    await expirePendingDeliveryStatement.run(
                        createdAt,
                        'Previous delivery attempt did not complete before lease expiry',
                        projectId,
                        subscriptionId,
                        pending.id
                    )
                }

                await insertDeliveryStatement.run(
                    deliveryId,
                    projectId,
                    subscriptionId,
                    eventId,
                    eventSequence,
                    eventType,
                    attemptNumber,
                    'pending',
                    null,
                    null,
                    null,
                    leaseExpiresAt,
                    createdAt,
                    0
                )
                await pruneDeliveriesStatement.run(
                    projectId,
                    subscriptionId,
                    WEBHOOK_DELIVERY_HISTORY_LIMIT
                )
                const stored = await loadDeliveryStatement.get(
                    projectId,
                    subscriptionId,
                    deliveryId
                )
                if (stored === null) {
                    return { kind: 'skipped' } as const
                }
                return {
                    kind: 'claimed',
                    delivery: toDelivery(stored),
                } as const
            }, 'immediate')
        },

        async completeDeliveryAttempt(
            input: CompleteWebhookDeliveryAttemptInput
        ): Promise<WebhookDelivery | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subscriptionId = requireNonBlank(input.subscriptionId, 'subscriptionId')
            const deliveryId = requireNonBlank(input.deliveryId, 'deliveryId')
            const expectedCursorSequence =
                normalizeOptionalNonNegativeInteger(
                    input.expectedCursorSequence,
                    'expectedCursorSequence'
                ) ?? 0
            const eventSequence = requirePositiveInteger(input.eventSequence, 'eventSequence')
            if (
                input.status !== 'delivered' &&
                input.status !== 'retrying' &&
                input.status !== 'failed'
            ) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'Webhook delivery completion status is invalid'
                )
            }
            const responseStatus = normalizeOptionalHttpStatus(input.responseStatus)
            const durationMs = normalizeOptionalNonNegativeInteger(input.durationMs, 'durationMs')
            const responseExcerpt = truncateWebhookResponseExcerpt(input.responseExcerpt)
            const completedAt = requireTimestamp(input.completedAt ?? now(), 'completedAt')
            const pauseReason =
                input.pauseReason === undefined || input.pauseReason === null
                    ? null
                    : normalizePausedReason(input.pauseReason)

            return database.sql.transaction(async () => {
                const existingDelivery = await loadDeliveryStatement.get(
                    projectId,
                    subscriptionId,
                    deliveryId
                )
                if (existingDelivery === null || existingDelivery.status !== 'pending') {
                    return null
                }

                const nextAttemptAt =
                    input.status !== 'retrying' ||
                    input.nextAttemptAt === null ||
                    input.nextAttemptAt === undefined
                        ? null
                        : Math.max(
                              requireTimestamp(input.nextAttemptAt, 'nextAttemptAt'),
                              existingDelivery.createdAt
                          )

                const updated = await updatePendingDeliveryStatement.run(
                    input.status,
                    responseStatus,
                    durationMs,
                    responseExcerpt,
                    nextAttemptAt,
                    projectId,
                    subscriptionId,
                    deliveryId
                )
                if (updated.changes !== 1) {
                    return null
                }

                await pruneDeliveriesStatement.run(
                    projectId,
                    subscriptionId,
                    WEBHOOK_DELIVERY_HISTORY_LIMIT
                )

                if (input.status === 'delivered') {
                    await advanceCursorStatement.run(
                        eventSequence,
                        completedAt,
                        projectId,
                        subscriptionId,
                        expectedCursorSequence
                    )
                } else if (input.status === 'failed' && pauseReason !== null) {
                    await pauseSubscriptionAndNotifyOwners(
                        projectId,
                        subscriptionId,
                        pauseReason,
                        completedAt
                    )
                }

                const stored = await loadDeliveryStatement.get(
                    projectId,
                    subscriptionId,
                    deliveryId
                )
                return stored === null ? null : toDelivery(stored)
            }, 'immediate')
        },
    }

    async function pauseSubscriptionAndNotifyOwners(
        projectId: string,
        subscriptionId: string,
        reason: string,
        pausedAt?: number
    ): Promise<PauseWebhookWithReasonResult | null> {
        const existing = await loadSubscriptionStatement.get(projectId, subscriptionId)
        if (existing === null) return null

        const timestamp = Math.max(
            requireTimestamp(pausedAt ?? now(), 'pausedAt'),
            existing.createdAt
        )
        const systemActor = await loadSystemActorStatement.get(projectId)
        const updatedByActorId = systemActor?.id ?? existing.updatedByActorId

        await pauseSubscriptionStatement.run(
            reason,
            updatedByActorId,
            timestamp,
            projectId,
            subscriptionId
        )

        const updated = await loadSubscriptionStatement.get(projectId, subscriptionId)
        if (updated === null) return null

        const auditEvent = await journal.append({
            projectId,
            actorId: updatedByActorId,
            name: 'webhook.paused',
            version: 1,
            subject: { type: 'webhook_subscription', id: subscriptionId },
            payload: {
                reason,
                host: webhookHost(existing.url),
            },
            occurredAt: timestamp,
        })

        const memberships = await access.listProjectMemberships(projectId, { joined: true })
        const ownerRecipients = new Map<
            string,
            { readonly userId: string; readonly actorId: string }
        >()
        for (const membership of memberships) {
            if (membership.role !== 'owner') continue
            const actor = await loadHumanActorStatement.get(projectId, membership.userId)
            if (actor !== null) {
                ownerRecipients.set(membership.userId, {
                    userId: membership.userId,
                    actorId: actor.id,
                })
            }
        }

        if (ownerRecipients.size === 0) {
            for (const actorId of [existing.createdByActorId, existing.updatedByActorId]) {
                const actorRow = await loadActorByIdStatement.get(projectId, actorId)
                if (actorRow !== null && actorRow.kind === 'human' && actorRow.subjectId !== null) {
                    ownerRecipients.set(actorRow.subjectId, {
                        userId: actorRow.subjectId,
                        actorId: actorRow.id,
                    })
                }
            }
        }

        const notifiedOwnerUserIds: string[] = []
        for (const recipient of ownerRecipients.values()) {
            const preference =
                (await loadUserPreferenceStatement.get(recipient.userId, 'webhook_paused')) ??
                (await loadProjectPreferenceStatement.get(
                    projectId,
                    recipient.actorId,
                    'webhook_paused'
                ))
            if (preference?.enabled === 0) continue

            const notification = createUserNotification({
                id: createId(),
                projectId,
                recipientUserId: recipient.userId,
                recipientActorId: recipient.actorId,
                sourceEventId: auditEvent.id,
                kind: 'webhook_paused',
                severity: 'error',
                subject: { type: 'webhook_subscription', id: subscriptionId },
                title: WEBHOOK_PAUSED_NOTIFICATION_TITLE,
                body: webhookPausedNotificationBody(webhookHost(existing.url)),
                createdAt: timestamp,
            })

            const inserted = await insertNotificationStatement.run(
                notification.id,
                projectId,
                notification.recipientUserId,
                recipient.actorId,
                notification.sourceEventId,
                notification.kind,
                notification.severity,
                notification.subject.type,
                notification.subject.id,
                notification.title,
                notification.body,
                notification.createdAt
            )
            if (inserted.changes > 0) {
                notifiedOwnerUserIds.push(recipient.userId)
            }
        }

        return {
            subscription: toSubscription(updated, timestamp),
            notifiedOwnerUserIds,
        }
    }

    return store
}

export type WebhookStore = ReturnType<typeof createWebhookStore>

function subscriptionSelect(predicate: string): string {
    return `
        select
            id,
            project_id as projectId,
            url,
            events_json as eventsJson,
            secret_version as secretVersion,
            previous_secret_expires_at as previousSecretExpiresAt,
            state,
            paused_reason as pausedReason,
            cursor_sequence as cursorSequence,
            created_by_actor_id as createdByActorId,
            updated_by_actor_id as updatedByActorId,
            created_at as createdAt,
            updated_at as updatedAt
        from webhook_subscriptions
        ${predicate}
    `
}

function deliverySelect(predicate: string): string {
    return `
        select
            id,
            project_id as projectId,
            subscription_id as subscriptionId,
            event_id as eventId,
            event_sequence as eventSequence,
            event_type as eventType,
            attempt_number as attemptNumber,
            status,
            response_status as responseStatus,
            duration_ms as durationMs,
            response_excerpt as responseExcerpt,
            next_attempt_at as nextAttemptAt,
            manual,
            created_at as createdAt
        from webhook_deliveries
        ${predicate}
    `
}

/** The host of a webhook URL, used to name the webhook in alerts. */
function webhookHost(url: string): string {
    try {
        return new URL(url).host || url
    } catch {
        return url
    }
}

function normalizeWebhookUrl(value: string): string {
    const normalized = requireNonBlank(value, 'url')
    if (normalized.length > WEBHOOK_URL_MAX_LENGTH) {
        throw new DomainInvariantError(
            'invalid_input',
            `Webhook URL must be at most ${WEBHOOK_URL_MAX_LENGTH} characters`
        )
    }
    return normalized
}

function normalizeWebhookEvents(
    events: readonly string[],
    validateEventType?: (value: string) => boolean
): readonly string[] {
    if (!Array.isArray(events) || events.length === 0) {
        throw new DomainInvariantError(
            'invalid_input',
            'Webhook subscription must subscribe to at least one event'
        )
    }
    const normalized: string[] = []
    const seen = new Set<string>()
    for (const raw of events) {
        const event = requireNonBlank(raw, 'event')
        if (validateEventType && !validateEventType(event)) {
            throw new DomainInvariantError('invalid_input', `Unsupported webhook event: ${event}`)
        }
        if (seen.has(event)) continue
        seen.add(event)
        normalized.push(event)
    }
    if (normalized.length === 0) {
        throw new DomainInvariantError(
            'invalid_input',
            'Webhook subscription must subscribe to at least one event'
        )
    }
    return normalized
}

function normalizePausedReason(reason: string | null | undefined): string | null {
    if (reason === null || reason === undefined) return null
    const trimmed = reason.trim()
    if (trimmed.length === 0) return null
    if (trimmed.length > WEBHOOK_PAUSED_REASON_MAX_LENGTH) {
        throw new DomainInvariantError(
            'invalid_input',
            `Paused reason must be at most ${WEBHOOK_PAUSED_REASON_MAX_LENGTH} characters`
        )
    }
    return trimmed
}

function requirePositiveInteger(value: number, label: string): number {
    if (!Number.isSafeInteger(value) || value < 1) {
        throw new DomainInvariantError('invalid_input', `${label} must be a positive integer`)
    }
    return value
}

function normalizeOptionalPositiveInteger(
    value: number | null | undefined,
    label: string
): number | null {
    if (value === null || value === undefined) return null
    return requirePositiveInteger(value, label)
}

function normalizeOptionalNonNegativeInteger(
    value: number | null | undefined,
    label: string
): number | null {
    if (value === null || value === undefined) return null
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new DomainInvariantError('invalid_input', `${label} must be a non-negative integer`)
    }
    return value
}

function normalizeOptionalHttpStatus(value: number | null | undefined): number | null {
    if (value === null || value === undefined) return null
    if (!Number.isSafeInteger(value) || value < 100 || value > 599) {
        throw new DomainInvariantError(
            'invalid_input',
            'responseStatus must be a valid HTTP status code between 100 and 599'
        )
    }
    return value
}

function normalizeDeliveryListLimit(limit: number | undefined): number {
    const resolved = limit ?? 50
    if (
        !Number.isSafeInteger(resolved) ||
        resolved < 1 ||
        resolved > WEBHOOK_DELIVERY_HISTORY_LIMIT
    ) {
        throw new DomainInvariantError(
            'invalid_input',
            `Webhook delivery limit must be between 1 and ${WEBHOOK_DELIVERY_HISTORY_LIMIT}`
        )
    }
    return resolved
}

function parseEventsJson(eventsJson: string): readonly WebhookEventType[] {
    let parsed: unknown
    try {
        parsed = JSON.parse(eventsJson)
    } catch {
        throw new DomainInvariantError('invalid_content', 'Stored webhook events JSON is invalid')
    }
    if (
        !Array.isArray(parsed) ||
        parsed.some(item => typeof item !== 'string' || !isWebhookEventType(item))
    ) {
        throw new DomainInvariantError(
            'invalid_content',
            'Stored webhook events JSON must be an array of supported webhook event types'
        )
    }
    return parsed as readonly WebhookEventType[]
}

function toSubscription(row: SubscriptionRow, at: number): WebhookSubscription {
    return {
        id: row.id,
        projectId: row.projectId,
        url: row.url,
        events: parseEventsJson(row.eventsJson),
        state: row.state,
        pausedReason: row.pausedReason,
        cursorSequence: row.cursorSequence,
        secretVersion: row.secretVersion,
        previousSecretExpiresAt:
            row.previousSecretExpiresAt !== null && row.previousSecretExpiresAt > at
                ? row.previousSecretExpiresAt
                : null,
        createdByActorId: row.createdByActorId,
        updatedByActorId: row.updatedByActorId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toDelivery(row: DeliveryRow): WebhookDelivery {
    return {
        id: row.id,
        projectId: row.projectId,
        subscriptionId: row.subscriptionId,
        eventId: row.eventId,
        eventSequence: row.eventSequence,
        eventType: row.eventType,
        attemptNumber: row.attemptNumber,
        status: row.status,
        responseStatus: row.responseStatus,
        durationMs: row.durationMs,
        responseExcerpt: row.responseExcerpt,
        nextAttemptAt: row.nextAttemptAt,
        manual: Number(row.manual) === 1,
        createdAt: row.createdAt,
    }
}

function toJournalRow(row: {
    readonly sequence: number
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
}): WebhookJournalRow {
    let metadata: Record<string, unknown> = {}
    if (row.metadataJson !== null) {
        try {
            const parsed: unknown = JSON.parse(row.metadataJson)
            if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
                metadata = parsed as Record<string, unknown>
            }
        } catch {
            metadata = {}
        }
    }
    return {
        sequence: Number(row.sequence),
        id: row.id,
        projectId: row.projectId,
        actorId: row.actorId,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        metadata,
        createdAt: Number(row.createdAt),
    }
}
