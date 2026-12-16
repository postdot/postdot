import {
    DomainInvariantError,
    isPersonalNotificationEventKind,
    personalNotificationChannels,
    personalNotificationEventKinds,
    projectNotificationTemplate,
    requireNonBlank,
    requireTimestamp,
    type ExternalEffectOutcome,
    type ExternalEffectWork,
    type ExpiredClaimRecovery,
    type NotificationSeverity,
    type PersonalNotificationChannel,
    type PersonalNotificationEventKind,
    type PersistedEffectOutcome,
} from '@postdot/core'

import { createAccessStore } from './access-store'
import type { DatabaseHandle } from './client'
import { defineTransaction } from './client'
import { createEventJournalStore, parseEventJournalCursor } from './event-journal-store'
import { parseSourceContent } from './manual-store/content-codec'
import { summarizeSourceExcerpt } from './manual-store/mappers'
import type { NotificationDestinationSecretCipher } from './notification-destination-secret-crypto'

const projectionName = 'personal-notification-delivery-v1'
const defaultProjectionLimit = 100
const maximumProjectionLimit = 500
export const defaultNtfyServerUrl = 'https://ntfy.sh'

export type PersonalChannel = Exclude<PersonalNotificationChannel, 'email'>
export type PersonalDeliveryState = 'pending' | 'running' | 'delivered' | 'failed' | 'ambiguous'

export interface PersonalNotificationPreference {
    readonly eventKind: PersonalNotificationEventKind
    readonly channel: PersonalNotificationChannel
    readonly enabled: boolean
}

export interface PersonalChannelSettings {
    readonly channel: PersonalNotificationChannel
    readonly configured: boolean
    readonly configuration: Readonly<Record<string, string>>
    readonly secretSet: boolean
    readonly lastDeliveryState: PersonalDeliveryState | null
}

export interface PersonalNotificationSettings {
    readonly preferences: readonly PersonalNotificationPreference[]
    readonly channels: readonly PersonalChannelSettings[]
    readonly email: { readonly address: string | null; readonly verified: boolean }
}

export interface PersonalChannelConfigInput {
    readonly configuration: Readonly<Record<string, string>>
    /** New secret value; omit to keep the stored secret. */
    readonly secret?: string | null
}

export interface PersonalChannelTarget {
    readonly channel: PersonalNotificationChannel
    readonly configuration: Readonly<Record<string, string>>
    readonly secret: string | null
}

export interface PersonalNotificationDelivery extends ExternalEffectWork {
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly eventKind: PersonalNotificationEventKind
    readonly sourceEventId: string
    readonly projectId: string
    readonly secretId: string | null
    readonly configuration: Readonly<Record<string, unknown>>
    readonly severity: NotificationSeverity
    readonly subject: { readonly type: string; readonly id: string }
    readonly title: string
    readonly body: string
    readonly urlPath: string
    readonly state: PersonalDeliveryState
    readonly nextAttemptAt: number
    readonly leaseToken: string | null
    readonly leaseExpiresAt: number | null
    readonly effectStartedAt: number | null
    readonly deliveredAt: number | null
    readonly failedAt: number | null
    readonly ambiguousAt: number | null
    readonly externalId: string | null
    readonly lastError: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface PersonalNotificationProjectionResult {
    readonly scanned: number
    readonly created: number
    readonly hasMore: boolean
}

export interface PersonalNotificationStoreOptions {
    readonly cipher?: NotificationDestinationSecretCipher
    readonly createId?: () => string
    readonly now?: () => number
}

interface PreferenceRow {
    readonly eventKind: PersonalNotificationEventKind
    readonly channel: PersonalNotificationChannel
    readonly enabled: number
}

interface ConfigRow {
    readonly id: string
    readonly channel: PersonalChannel
    readonly configurationJson: string
    readonly secretId: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface SecretRow {
    readonly id: string
    readonly userId: string
    readonly channel: PersonalChannel
    readonly version: number
    readonly state: 'active' | 'retired'
    readonly encryptionVersion: number
    readonly encryptionKeyId: string
    readonly ciphertext: Uint8Array
    readonly nonce: Uint8Array
    readonly createdAt: number
    readonly updatedAt: number
}

interface DeliveryRow {
    readonly id: string
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly eventKind: PersonalNotificationEventKind
    readonly sourceEventId: string
    readonly projectId: string
    readonly secretId: string | null
    readonly configurationJson: string
    readonly severity: NotificationSeverity
    readonly subjectType: string
    readonly subjectId: string
    readonly title: string
    readonly body: string
    readonly urlPath: string
    readonly state: PersonalDeliveryState
    readonly attemptCount: number
    readonly nextAttemptAt: number
    readonly leaseToken: string | null
    readonly leaseExpiresAt: number | null
    readonly effectStartedAt: number | null
    readonly deliveredAt: number | null
    readonly failedAt: number | null
    readonly ambiguousAt: number | null
    readonly externalId: string | null
    readonly lastError: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface PublicationContextRow {
    readonly postTitle: string | null
    readonly sourceContent: string
    readonly channelName: string | null
}

export function isPersonalChannel(value: string): value is PersonalChannel {
    return value === 'ntfy' || value === 'telegram'
}

export function normalizeNtfyConfiguration(configuration: Readonly<Record<string, string>>): {
    readonly serverUrl: string
    readonly topic: string
} {
    const topic = requireNonBlank(configuration.topic ?? '', 'ntfy topic')
    if (/[\s/\\]/.test(topic) || [...topic].some(char => char.charCodeAt(0) < 0x20)) {
        throw new DomainInvariantError(
            'invalid_input',
            'ntfy topic must not contain spaces, slashes or control characters'
        )
    }
    const serverUrlRaw = (configuration.serverUrl ?? '').trim() || defaultNtfyServerUrl
    let url: URL
    try {
        url = new URL(serverUrlRaw)
    } catch {
        throw new DomainInvariantError('invalid_input', 'ntfy server URL is not a valid URL')
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new DomainInvariantError('invalid_input', 'ntfy server URL must use HTTP or HTTPS')
    }
    if (url.username.length > 0 || url.password.length > 0) {
        throw new DomainInvariantError(
            'invalid_input',
            'ntfy server URL must not contain credentials'
        )
    }
    if (
        (url.pathname !== '/' && url.pathname !== '') ||
        url.search.length > 0 ||
        url.hash.length > 0
    ) {
        throw new DomainInvariantError(
            'invalid_input',
            'ntfy server URL must contain only an origin'
        )
    }
    return { serverUrl: url.origin, topic }
}

export function normalizeTelegramConfiguration(configuration: Readonly<Record<string, string>>): {
    readonly chatId: string
} {
    const chatId = requireNonBlank(configuration.chatId ?? '', 'Telegram chat id')
    if (/\s/.test(chatId) || chatId.length > 64) {
        throw new DomainInvariantError('invalid_input', 'Telegram chat id is invalid')
    }
    return { chatId }
}

export function normalizePersonalChannelConfiguration(
    channel: PersonalChannel,
    configuration: Readonly<Record<string, string>>
): Record<string, string> {
    return channel === 'ntfy'
        ? { ...normalizeNtfyConfiguration(configuration) }
        : { ...normalizeTelegramConfiguration(configuration) }
}

export function createPersonalNotificationStore(
    database: DatabaseHandle,
    options: PersonalNotificationStoreOptions = {}
) {
    const sql = database.sql
    const cipher = options.cipher
    const createId = options.createId ?? (() => crypto.randomUUID())
    const now = options.now ?? Date.now
    const access = createAccessStore(database)
    const journal = createEventJournalStore(database)

    const accountStatement = sql.statement<{ email: string; verified: number }, [string]>(
        'select email, email_verified as verified from "user" where id = ?1 and coalesce(banned, 0) = 0'
    )
    const listPreferencesStatement = sql.statement<PreferenceRow, [string]>(
        'select event_kind as eventKind, channel, enabled from user_notification_preferences where user_id = ?1'
    )
    const upsertPreferenceStatement = sql.statement<
        void,
        [
            id: string,
            userId: string,
            eventKind: string,
            channel: string,
            enabled: number,
            ts: number,
        ]
    >(`
        insert into user_notification_preferences (
            id, user_id, event_kind, channel, enabled, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?6)
        on conflict(user_id, event_kind, channel) do update set
            enabled = excluded.enabled, updated_at = excluded.updated_at
    `)
    const loadConfigStatement = sql.statement<ConfigRow, [string, string]>(
        'select id, channel, configuration_json as configurationJson, secret_id as secretId, created_at as createdAt, updated_at as updatedAt from user_notification_channel_configs where user_id = ?1 and channel = ?2'
    )
    const listConfigsStatement = sql.statement<ConfigRow, [string]>(
        'select id, channel, configuration_json as configurationJson, secret_id as secretId, created_at as createdAt, updated_at as updatedAt from user_notification_channel_configs where user_id = ?1 order by channel'
    )
    const insertConfigStatement = sql.statement<
        void,
        [id: string, userId: string, channel: string, configJson: string, ts: number]
    >(`
        insert into user_notification_channel_configs (
            id, user_id, channel, configuration_json, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?5)
    `)
    const updateConfigStatement = sql.statement<
        { readonly changes: number },
        [
            configJson: string,
            secretId: string | null,
            updatedAt: number,
            userId: string,
            channel: string,
        ]
    >(`
        update user_notification_channel_configs
        set configuration_json = ?1, secret_id = ?2, updated_at = ?3
        where user_id = ?4 and channel = ?5
    `)
    const deleteConfigStatement = sql.statement<{ readonly changes: number }, [string, string]>(
        'delete from user_notification_channel_configs where user_id = ?1 and channel = ?2'
    )
    const loadActiveSecretStatement = sql.statement<SecretRow, [string, string]>(
        secretSelect("where s.user_id = ?1 and s.channel = ?2 and s.state = 'active'")
    )
    const loadSecretStatement = sql.statement<SecretRow, [string]>(secretSelect('where s.id = ?1'))
    const retireActiveSecretStatement = sql.statement<
        { readonly changes: number },
        [updatedAt: number, userId: string, channel: string]
    >(`
        update user_notification_channel_secrets
        set state = 'retired', updated_at = ?1
        where user_id = ?2 and channel = ?3 and state = 'active'
    `)
    const insertSecretStatement = sql.statement<
        void,
        [
            id: string,
            userId: string,
            channel: string,
            version: number,
            encVersion: number,
            keyId: string,
            ciphertext: Uint8Array,
            nonce: Uint8Array,
            ts: number,
        ]
    >(`
        insert into user_notification_channel_secrets (
            id, user_id, channel, version, state, encryption_version, encryption_key_id,
            ciphertext, nonce, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, 'active', ?5, ?6, ?7, ?8, ?9, ?9)
    `)
    const deleteSecretsStatement = sql.statement<{ readonly changes: number }, [string, string]>(
        'delete from user_notification_channel_secrets where user_id = ?1 and channel = ?2'
    )
    const latestDeliveryStateStatement = sql.statement<
        { readonly state: PersonalDeliveryState },
        [string, string]
    >(`
        select state from user_notification_deliveries
        where user_id = ?1 and channel = ?2
        order by created_at desc, id desc limit 1
    `)
    const listProjectIdsStatement = sql.statement<{ readonly id: string }, []>(
        'select id from projects order by created_at, id'
    )
    const listProjectUserIdsStatement = sql.statement<{ readonly userId: string }, [string]>(
        "select distinct subject_id as userId from actors where project_id = ?1 and kind = 'human' and subject_id is not null order by subject_id"
    )
    const loadActorUserStatement = sql.statement<
        { readonly userId: string | null },
        [string, string]
    >('select subject_id as userId from actors where project_id = ?1 and id = ?2')
    const loadPublicationContextStatement = sql.statement<PublicationContextRow, [string, string]>(`
        select posts.title as postTitle, posts.source_content as sourceContent, channels.name as channelName
        from publications
        inner join posts on posts.id = publications.post_id and posts.project_id = publications.project_id
        inner join project_channel_contexts as channels
            on channels.id = publications.channel_id and channels.project_id = publications.project_id
        where publications.project_id = ?1 and publications.id = ?2
    `)
    const loadCursorStatement = sql.statement<{ readonly cursor: string | null }, [string, string]>(
        'select cursor from notification_delivery_projection_cursors where project_id = ?1 and projection = ?2'
    )
    const upsertCursorStatement = sql.statement<
        void,
        [id: string, projectId: string, projection: string, cursor: string, ts: number]
    >(`
        insert into notification_delivery_projection_cursors (
            id, project_id, projection, cursor, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?5)
        on conflict(project_id, projection) do update set
            cursor = excluded.cursor, updated_at = excluded.updated_at
    `)
    const insertDeliveryStatement = sql.statement<
        { readonly changes: number },
        [
            id: string,
            userId: string,
            channel: string,
            eventKind: string,
            sourceEventId: string,
            projectId: string,
            secretId: string | null,
            configJson: string,
            severity: NotificationSeverity,
            subjectType: string,
            subjectId: string,
            title: string,
            body: string,
            urlPath: string,
            ts: number,
        ]
    >(`
        insert into user_notification_deliveries (
            id, user_id, channel, event_kind, source_event_id, project_id, secret_id,
            configuration_json, severity, subject_type, subject_id, title, body, url_path,
            next_attempt_at, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15, ?15)
        on conflict(user_id, channel, source_event_id) do nothing
    `)
    const deliveryColumns = `
        d.id, d.user_id as userId, d.channel, d.event_kind as eventKind,
        d.source_event_id as sourceEventId, d.project_id as projectId, d.secret_id as secretId,
        d.configuration_json as configurationJson, d.severity, d.subject_type as subjectType,
        d.subject_id as subjectId, d.title, d.body, d.url_path as urlPath, d.state,
        d.attempt_count as attemptCount, d.next_attempt_at as nextAttemptAt,
        d.lease_token as leaseToken, d.lease_expires_at as leaseExpiresAt,
        d.effect_started_at as effectStartedAt, d.delivered_at as deliveredAt,
        d.failed_at as failedAt, d.ambiguous_at as ambiguousAt, d.external_id as externalId,
        d.last_error as lastError, d.created_at as createdAt, d.updated_at as updatedAt
    `
    const expiredDeliveryStatement = sql.statement<
        {
            readonly id: string
            readonly effectStartedAt: number | null
            readonly createdAt: number
        },
        [number]
    >(`
        select id, effect_started_at as effectStartedAt, created_at as createdAt
        from user_notification_deliveries
        where state = 'running' and lease_expires_at <= ?1
        order by lease_expires_at, id
    `)
    const requeueExpiredStatement = sql.statement<
        { readonly changes: number },
        [number, number, string]
    >(`
        update user_notification_deliveries
        set state = 'pending', lease_token = null, lease_expires_at = null,
            next_attempt_at = ?1, updated_at = ?2
        where id = ?3 and state = 'running'
    `)
    const markExpiredAmbiguousStatement = sql.statement<
        { readonly changes: number },
        [number, number, string, string]
    >(`
        update user_notification_deliveries
        set state = 'ambiguous', lease_token = null, lease_expires_at = null,
            ambiguous_at = ?1, last_error = ?3, updated_at = ?2
        where id = ?4 and state = 'running'
    `)
    const claimDeliveryStatement = sql.statement<
        { readonly changes: number },
        [claimToken: string, leaseExpiresAt: number, now: number]
    >(`
        update user_notification_deliveries
        set state = 'running', lease_token = ?1, lease_expires_at = ?2,
            attempt_count = attempt_count + 1, updated_at = ?3
        where id = (
            select d.id
            from user_notification_deliveries d
            where d.state = 'pending'
              and not exists (select 1 from resource_lifecycles where kind = 'project' and resource_id = d.project_id and state <> 'active')
              and d.next_attempt_at <= ?3
            order by d.next_attempt_at, d.created_at, d.id
            limit 1
        )
          and state = 'pending'
    `)
    const loadClaimedDeliveryStatement = sql.statement<DeliveryRow, [string]>(
        `select ${deliveryColumns} from user_notification_deliveries d where d.lease_token = ?1 and d.state = 'running'`
    )
    const startDeliveryEffectStatement = sql.statement<
        { readonly changes: number },
        [number, string, string]
    >(`
        update user_notification_deliveries
        set effect_started_at = coalesce(effect_started_at, ?1), updated_at = ?1
        where id = ?2 and state = 'running' and lease_token = ?3
    `)
    const loadCompletionDeliveryStatement = sql.statement<DeliveryRow, [string, string]>(
        `select ${deliveryColumns} from user_notification_deliveries d where d.id = ?1 and d.state = 'running' and d.lease_token = ?2`
    )
    const completePublishedStatement = sql.statement<
        { readonly changes: number },
        [number, string | null, string, string]
    >(`
        update user_notification_deliveries
        set state = 'delivered', delivered_at = ?1, external_id = ?2,
            lease_token = null, lease_expires_at = null, last_error = null, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const completeRetryableStatement = sql.statement<
        { readonly changes: number },
        [number, number, string, string, string]
    >(`
        update user_notification_deliveries
        set state = 'pending', next_attempt_at = ?1, lease_token = null,
            lease_expires_at = null, effect_started_at = null, last_error = ?3, updated_at = ?2
        where id = ?4 and state = 'running' and lease_token = ?5
    `)
    const completeFailedStatement = sql.statement<
        { readonly changes: number },
        [number, string, string, string]
    >(`
        update user_notification_deliveries
        set state = 'failed', failed_at = ?1, lease_token = null,
            lease_expires_at = null, last_error = ?2, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const completeAmbiguousStatement = sql.statement<
        { readonly changes: number },
        [number, string, string, string]
    >(`
        update user_notification_deliveries
        set state = 'ambiguous', ambiguous_at = ?1, lease_token = null,
            lease_expires_at = null, last_error = ?2, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const getNextDeliveryAtStatement = sql.statement<
        { readonly nextAttemptAt: number | null },
        []
    >(`
        select min(case when state = 'running' then lease_expires_at else next_attempt_at end) as nextAttemptAt
        from user_notification_deliveries
        where state in ('pending', 'running')
    `)

    function requireCipher(): NotificationDestinationSecretCipher {
        if (cipher === undefined) {
            throw new DomainInvariantError(
                'invalid_input',
                'Personal notification secrets are not configured on this installation'
            )
        }
        return cipher
    }

    async function encryptSecret(
        userId: string,
        channel: PersonalChannel,
        secret: string,
        timestamp: number
    ): Promise<{ readonly id: string; readonly version: number }> {
        const active = await loadActiveSecretStatement.get(userId, channel)
        const version = (active?.version ?? 0) + 1
        const secretId = createId()
        const envelope = await requireCipher().encrypt(
            { recordId: secretId, purpose: [`personal:${channel}`, String(version)] },
            JSON.stringify({ token: secret })
        )
        await retireActiveSecretStatement.run(timestamp, userId, channel)
        await insertSecretStatement.run(
            secretId,
            userId,
            channel,
            version,
            envelope.version,
            envelope.keyId,
            envelope.ciphertext,
            envelope.nonce,
            timestamp
        )
        return { id: secretId, version }
    }

    async function decryptSecret(row: SecretRow): Promise<string> {
        const plaintext = await requireCipher().decrypt(
            { recordId: row.id, purpose: [`personal:${row.channel}`, String(row.version)] },
            {
                version: row.encryptionVersion as 1,
                keyId: row.encryptionKeyId,
                ciphertext: row.ciphertext,
                nonce: row.nonce,
            }
        )
        const parsed = JSON.parse(plaintext) as { readonly token?: unknown }
        if (typeof parsed.token !== 'string' || parsed.token.length === 0) {
            throw new DomainInvariantError('invalid_input', 'Stored notification secret is invalid')
        }
        return parsed.token
    }

    async function getSettings(userId: string): Promise<PersonalNotificationSettings> {
        const id = requireNonBlank(userId, 'userId')
        const account = await accountStatement.get(id)
        const preferences = new Map<string, PersonalNotificationPreference>()
        for (const eventKind of personalNotificationEventKinds)
            for (const channel of personalNotificationChannels)
                preferences.set(`${eventKind}:${channel}`, { eventKind, channel, enabled: false })
        for (const row of await listPreferencesStatement.all(id)) {
            preferences.set(`${row.eventKind}:${row.channel}`, {
                eventKind: row.eventKind,
                channel: row.channel,
                enabled: row.enabled === 1,
            })
        }
        const channels: PersonalChannelSettings[] = [
            {
                channel: 'email',
                configured: account?.verified === 1,
                configuration: {},
                secretSet: false,
                lastDeliveryState:
                    (await latestDeliveryStateStatement.get(id, 'email'))?.state ?? null,
            },
        ]
        for (const channel of ['ntfy', 'telegram'] as const) {
            const config = await loadConfigStatement.get(id, channel)
            channels.push({
                channel,
                configured: config !== null,
                configuration: config === null ? {} : parseStringRecord(config.configurationJson),
                secretSet: config?.secretId != null,
                lastDeliveryState:
                    (await latestDeliveryStateStatement.get(id, channel))?.state ?? null,
            })
        }
        return {
            preferences: [...preferences.values()],
            channels,
            email: {
                address: account?.email ?? null,
                verified: account?.verified === 1,
            },
        }
    }

    const projectTransaction = defineTransaction(
        database,
        async (projectId: string, limit: number): Promise<PersonalNotificationProjectionResult> => {
            const storedCursor =
                (await loadCursorStatement.get(projectId, projectionName))?.cursor ?? null
            const after = storedCursor === null ? null : parseEventJournalCursor(storedCursor)
            const events = await journal.readAfter({ projectId, after, limit })
            if (events.length === 0) return { scanned: 0, created: 0, hasMore: false }

            const recipientIds = (await listProjectUserIdsStatement.all(projectId)).map(
                row => row.userId
            )
            const prefByUser = new Map<string, Map<string, boolean>>()
            const configByUser = new Map<string, Map<PersonalChannel, ConfigRow>>()
            for (const userId of recipientIds) {
                const prefs = new Map<string, boolean>()
                for (const row of await listPreferencesStatement.all(userId))
                    prefs.set(`${row.eventKind}:${row.channel}`, row.enabled === 1)
                prefByUser.set(userId, prefs)
                const configs = new Map<PersonalChannel, ConfigRow>()
                for (const row of await listConfigsStatement.all(userId))
                    configs.set(row.channel, row)
                configByUser.set(userId, configs)
            }

            let created = 0
            for (const event of events) {
                const template = projectNotificationTemplate(event)
                if (template === null || !isPersonalNotificationEventKind(template.kind)) continue
                const eventKind = template.kind

                let recipients = recipientIds
                if (eventKind === 'approval_waiting') {
                    const requester =
                        (await loadActorUserStatement.get(projectId, event.actorId))?.userId ?? null
                    const editors: string[] = []
                    for (const userId of recipientIds) {
                        if (userId === requester) continue
                        if (await access.canAccessProject(projectId, userId, 'editor'))
                            editors.push(userId)
                    }
                    recipients = editors
                }

                const context =
                    event.subject.type === 'publication'
                        ? await loadPublicationContextStatement.get(projectId, event.subject.id)
                        : null
                const body = enrichedBody(eventKind, template.body, context)
                const urlPath = `/dashboard/projects/${encodeURIComponent(projectId)}/publications/${encodeURIComponent(event.subject.id)}`

                for (const userId of recipients) {
                    const prefs = prefByUser.get(userId)!
                    for (const channel of personalNotificationChannels) {
                        if (prefs.get(`${eventKind}:${channel}`) !== true) continue
                        let configurationJson = '{}'
                        let secretId: string | null = null
                        if (channel === 'email') {
                            const account = await accountStatement.get(userId)
                            if (account?.verified !== 1) continue
                        } else {
                            const config = configByUser.get(userId)?.get(channel)
                            if (config === undefined) continue
                            configurationJson = config.configurationJson
                            secretId = config.secretId
                        }
                        created += (
                            await insertDeliveryStatement.run(
                                createId(),
                                userId,
                                channel,
                                eventKind,
                                event.id,
                                projectId,
                                secretId,
                                configurationJson,
                                template.severity,
                                event.subject.type,
                                event.subject.id,
                                template.title,
                                body,
                                urlPath,
                                event.occurredAt
                            )
                        ).changes
                    }
                }
            }

            const cursor = events.at(-1)?.cursor
            if (cursor === undefined) {
                throw new DomainInvariantError('invalid_input', 'notification cursor is missing')
            }
            await upsertCursorStatement.run(
                createId(),
                projectId,
                projectionName,
                cursor,
                Math.max(requireTimestamp(now(), 'now'), events.at(-1)?.occurredAt ?? 0)
            )
            return { scanned: events.length, created, hasMore: events.length === limit }
        }
    )

    const recoverExpiredTransaction = defineTransaction(
        database,
        async (at: number): Promise<ExpiredClaimRecovery> => {
            const requeuedJobIds: string[] = []
            const ambiguousJobIds: string[] = []
            for (const delivery of await expiredDeliveryStatement.all(at)) {
                const recoveredAt = Math.max(at, delivery.createdAt)
                if (delivery.effectStartedAt === null) {
                    if (
                        (await requeueExpiredStatement.run(recoveredAt, recoveredAt, delivery.id))
                            .changes === 1
                    )
                        requeuedJobIds.push(delivery.id)
                    continue
                }
                if (
                    (
                        await markExpiredAmbiguousStatement.run(
                            Math.max(recoveredAt, delivery.effectStartedAt),
                            Math.max(recoveredAt, delivery.effectStartedAt),
                            'The notification delivery lease expired after the external-effect boundary',
                            delivery.id
                        )
                    ).changes === 1
                )
                    ambiguousJobIds.push(delivery.id)
            }
            return { requeuedJobIds, ambiguousJobIds }
        }
    )

    const setChannelConfigTransaction = defineTransaction(
        database,
        async (
            userId: string,
            channel: PersonalChannel,
            configurationJson: string,
            secret: string | null,
            keepSecret: boolean
        ) => {
            const timestamp = requireTimestamp(now(), 'now')
            const existing = await loadConfigStatement.get(userId, channel)
            const existingCreatedAt = existing?.createdAt ?? timestamp
            const at = Math.max(timestamp, existingCreatedAt)
            let secretId = keepSecret ? (existing?.secretId ?? null) : null
            if (secret !== null) {
                secretId = (await encryptSecret(userId, channel, secret, at)).id
            }
            if (existing === null) {
                await insertConfigStatement.run(createId(), userId, channel, configurationJson, at)
                if (secretId !== null)
                    await updateConfigStatement.run(
                        configurationJson,
                        secretId,
                        at,
                        userId,
                        channel
                    )
            } else {
                await updateConfigStatement.run(configurationJson, secretId, at, userId, channel)
            }
        }
    )

    return {
        getSettings,
        async setPreference(
            userId: string,
            eventKind: PersonalNotificationEventKind,
            channel: PersonalNotificationChannel,
            enabled: boolean
        ): Promise<PersonalNotificationPreference> {
            const id = requireNonBlank(userId, 'userId')
            if (!isPersonalNotificationEventKind(eventKind)) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'notification event kind is invalid'
                )
            }
            if (!(personalNotificationChannels as readonly string[]).includes(channel)) {
                throw new DomainInvariantError('invalid_input', 'notification channel is invalid')
            }
            await upsertPreferenceStatement.run(
                createId(),
                id,
                eventKind,
                channel,
                enabled ? 1 : 0,
                requireTimestamp(now(), 'now')
            )
            return { eventKind, channel, enabled }
        },
        async setChannelConfig(
            userId: string,
            channel: PersonalChannel,
            input: PersonalChannelConfigInput
        ): Promise<PersonalChannelSettings> {
            const id = requireNonBlank(userId, 'userId')
            if (!isPersonalChannel(channel)) {
                throw new DomainInvariantError('invalid_input', 'notification channel is invalid')
            }
            const configuration = normalizePersonalChannelConfiguration(
                channel,
                input.configuration
            )
            const secret =
                input.secret === undefined || input.secret === null
                    ? null
                    : requireNonBlank(input.secret, 'secret')
            const keepSecret = input.secret === undefined
            if (channel === 'telegram' && secret === null && !keepSecret) {
                throw new DomainInvariantError('invalid_input', 'Telegram bot token is required')
            }
            if (channel === 'telegram' && secret === null) {
                const existing = await loadConfigStatement.get(id, channel)
                if (existing?.secretId == null) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'Telegram bot token is required'
                    )
                }
            }
            await setChannelConfigTransaction.immediate(
                id,
                channel,
                JSON.stringify(configuration),
                secret,
                keepSecret
            )
            const settings = await getSettings(id)
            return settings.channels.find(item => item.channel === channel)!
        },
        async clearChannelConfig(userId: string, channel: PersonalChannel): Promise<void> {
            const id = requireNonBlank(userId, 'userId')
            if (!isPersonalChannel(channel)) {
                throw new DomainInvariantError('invalid_input', 'notification channel is invalid')
            }
            await database.sql.transaction(async () => {
                await deleteConfigStatement.run(id, channel)
                await deleteSecretsStatement.run(id, channel)
            }, 'immediate')
        },
        async resolveChannelTarget(
            userId: string,
            channel: PersonalNotificationChannel,
            override?: {
                readonly configuration?: Readonly<Record<string, string>>
                readonly secret?: string | null
            }
        ): Promise<PersonalChannelTarget | null> {
            const id = requireNonBlank(userId, 'userId')
            if (channel === 'email') {
                const account = await accountStatement.get(id)
                if (account?.verified !== 1) return null
                return { channel, configuration: {}, secret: null }
            }
            const config = await loadConfigStatement.get(id, channel)
            const configuration =
                override?.configuration !== undefined
                    ? normalizePersonalChannelConfiguration(channel, override.configuration)
                    : config === null
                      ? null
                      : parseStringRecord(config.configurationJson)
            if (configuration === null) return null
            let secret: string | null = null
            if (override?.secret !== undefined) {
                secret =
                    override.secret === null ? null : requireNonBlank(override.secret, 'secret')
            } else if (config?.secretId != null) {
                const row = await loadSecretStatement.get(config.secretId)
                if (row !== null && row.userId === id && row.channel === channel)
                    secret = await decryptSecret(row)
            }
            if (channel === 'telegram' && secret === null) return null
            return { channel, configuration, secret }
        },
        async resolveSecretForClaim(
            delivery: PersonalNotificationDelivery
        ): Promise<string | null> {
            if (delivery.secretId === null) return null
            const row = await loadSecretStatement.get(delivery.secretId)
            if (row === null || row.userId !== delivery.userId || row.channel !== delivery.channel)
                return null
            return decryptSecret(row)
        },
        async resolveRecipientEmail(userId: string, projectId: string): Promise<string | null> {
            if (!(await access.canAccessProject(projectId, userId))) return null
            const account = await accountStatement.get(userId)
            return account?.verified === 1 ? account.email : null
        },
        async userCanAccessProject(userId: string, projectId: string): Promise<boolean> {
            return access.canAccessProject(projectId, userId)
        },
        async listProjectIds(): Promise<readonly string[]> {
            return (await listProjectIdsStatement.all()).map(row => row.id)
        },
        async project(
            projectId: string,
            limit = defaultProjectionLimit
        ): Promise<PersonalNotificationProjectionResult> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumProjectionLimit) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `notification delivery projection limit must be between 1 and ${maximumProjectionLimit}`
                )
            }
            return projectTransaction.immediate(normalizedProjectId, limit)
        },
        async recoverExpiredClaims(at: number): Promise<ExpiredClaimRecovery> {
            const timestamp = requireTimestamp(at, 'now')
            if (
                !sql.inTransaction() &&
                (await expiredDeliveryStatement.all(timestamp)).length === 0
            ) {
                return { requeuedJobIds: [], ambiguousJobIds: [] }
            }
            return recoverExpiredTransaction.immediate(timestamp)
        },
        async claimNextDueJob(input: {
            readonly actorId: string
            readonly claimToken: string
            readonly now: number
            readonly leaseExpiresAt: number
        }): Promise<PersonalNotificationDelivery | null> {
            requireNonBlank(input.actorId, 'actorId')
            const claimToken = requireNonBlank(input.claimToken, 'claimToken')
            const timestamp = requireTimestamp(input.now, 'now')
            const leaseExpiresAt = requireTimestamp(input.leaseExpiresAt, 'leaseExpiresAt')
            if (leaseExpiresAt <= timestamp) {
                throw new DomainInvariantError('invalid_time', 'leaseExpiresAt must be after now')
            }
            await claimDeliveryStatement.run(claimToken, leaseExpiresAt, timestamp)
            const row = await loadClaimedDeliveryStatement.get(claimToken)
            return row === null ? null : toDelivery(row)
        },
        async startExternalEffect(
            deliveryId: string,
            claimToken: string,
            at: number
        ): Promise<boolean> {
            return (
                (
                    await startDeliveryEffectStatement.run(
                        requireTimestamp(at, 'effectStartedAt'),
                        requireNonBlank(deliveryId, 'deliveryId'),
                        requireNonBlank(claimToken, 'claimToken')
                    )
                ).changes === 1
            )
        },
        async completeExternalEffect(input: {
            readonly jobId: string
            readonly claimToken: string
            readonly completedAt: number
            readonly outcome: ExternalEffectOutcome
            readonly retryAt?: number | null
        }): Promise<PersistedEffectOutcome | null> {
            const id = requireNonBlank(input.jobId, 'jobId')
            const claimToken = requireNonBlank(input.claimToken, 'claimToken')
            const existing = await loadCompletionDeliveryStatement.get(id, claimToken)
            if (existing === null) return null
            const completedAt = Math.max(
                requireTimestamp(input.completedAt, 'completedAt'),
                existing.createdAt
            )
            if (existing.effectStartedAt === null || completedAt < existing.effectStartedAt) {
                throw new DomainInvariantError(
                    'invalid_time',
                    'Completion cannot predate the external-effect boundary'
                )
            }
            if (input.outcome.type === 'published') {
                return (
                    await completePublishedStatement.run(
                        completedAt,
                        input.outcome.externalId ?? null,
                        id,
                        claimToken
                    )
                ).changes === 1
                    ? 'published'
                    : null
            }
            if (
                input.outcome.type === 'retryable_failure' &&
                input.retryAt !== null &&
                input.retryAt !== undefined
            ) {
                const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
                const retryAt = Math.max(requireTimestamp(input.retryAt, 'retryAt'), completedAt)
                return (
                    await completeRetryableStatement.run(
                        retryAt,
                        completedAt,
                        errorMessage,
                        id,
                        claimToken
                    )
                ).changes === 1
                    ? 'retry_scheduled'
                    : null
            }
            if (input.outcome.type === 'ambiguous') {
                const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
                return (
                    await completeAmbiguousStatement.run(completedAt, errorMessage, id, claimToken)
                ).changes === 1
                    ? 'ambiguous'
                    : null
            }
            const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
            return (await completeFailedStatement.run(completedAt, errorMessage, id, claimToken))
                .changes === 1
                ? 'failed'
                : null
        },
        async getNextAttemptAt(): Promise<number | null> {
            return (await getNextDeliveryAtStatement.get())?.nextAttemptAt ?? null
        },
        async listDeliveries(userId: string): Promise<readonly PersonalNotificationDelivery[]> {
            const id = requireNonBlank(userId, 'userId')
            const rows = await sql
                .statement<DeliveryRow, [string]>(
                    `select ${deliveryColumns} from user_notification_deliveries d where d.user_id = ?1 order by d.created_at desc, d.id desc limit 100`
                )
                .all(id)
            return rows.map(toDelivery)
        },
    }
}

export type PersonalNotificationStore = ReturnType<typeof createPersonalNotificationStore>

function secretSelect(predicate: string): string {
    return `
        select
            s.id, s.user_id as userId, s.channel, s.version, s.state,
            s.encryption_version as encryptionVersion, s.encryption_key_id as encryptionKeyId,
            s.ciphertext, s.nonce, s.created_at as createdAt, s.updated_at as updatedAt
        from user_notification_channel_secrets s
        ${predicate}
    `
}

function toDelivery(row: DeliveryRow): PersonalNotificationDelivery {
    return {
        id: row.id,
        attempts: row.attemptCount,
        userId: row.userId,
        channel: row.channel,
        eventKind: row.eventKind,
        sourceEventId: row.sourceEventId,
        projectId: row.projectId,
        secretId: row.secretId,
        configuration: parseConfiguration(row.configurationJson),
        severity: row.severity,
        subject: { type: row.subjectType, id: row.subjectId },
        title: row.title,
        body: row.body,
        urlPath: row.urlPath,
        state: row.state,
        nextAttemptAt: row.nextAttemptAt,
        leaseToken: row.leaseToken,
        leaseExpiresAt: row.leaseExpiresAt,
        effectStartedAt: row.effectStartedAt,
        deliveredAt: row.deliveredAt,
        failedAt: row.failedAt,
        ambiguousAt: row.ambiguousAt,
        externalId: row.externalId,
        lastError: row.lastError,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function parseConfiguration(value: string): Readonly<Record<string, unknown>> {
    const parsed = JSON.parse(value) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new DomainInvariantError('invalid_input', 'notification configuration is invalid')
    }
    return parsed as Readonly<Record<string, unknown>>
}

function parseStringRecord(value: string): Record<string, string> {
    const parsed = parseConfiguration(value)
    const result: Record<string, string> = {}
    for (const [key, entry] of Object.entries(parsed)) {
        if (typeof entry === 'string') result[key] = entry
    }
    return result
}

function enrichedBody(
    eventKind: PersonalNotificationEventKind,
    fallback: string,
    context: PublicationContextRow | null
): string {
    const postTitle =
        context?.postTitle?.trim() ||
        (context === null
            ? null
            : summarizeSourceExcerpt(parseSourceContent(context.sourceContent))) ||
        null
    const channelName = context?.channelName?.trim()
    if (!postTitle || !channelName) return fallback
    const title = truncate(postTitle, 120)
    const channel = truncate(channelName, 80)
    switch (eventKind) {
        case 'approval_waiting':
            return `${title} on ${channel} is waiting for your approval.`
        case 'publication_failed':
            return `${title} on ${channel} failed to publish.`
        case 'manual_due':
            return `${title} on ${channel} is due. Publish it by hand now.`
    }
}

function truncate(value: string, maximum: number): string {
    return value.length <= maximum ? value : value.slice(0, maximum)
}
